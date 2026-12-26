-- Cash, trades and portfolio state are written only by server-side code
-- (small-apps decision 23). Clients keep their reads, plus updates to the
-- descriptive columns of portfolios they could already update.

-- ===== Close the direct path =====
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON
  portfolios, holdings, trades, benchmark_holdings, benchmark_trades,
  pending_trade_orders, portfolio_snapshots, portfolio_resets
  FROM PUBLIC, anon, authenticated;

GRANT UPDATE (name, description, benchmark_ticker, visibility, is_public,
              share_holdings, fund_name, fund_thesis)
  ON portfolios TO authenticated;

-- Entering a competition goes through /api/competitions/register, which
-- applies the roster, domain and consent rules. Admins keep their own policy.
DROP POLICY IF EXISTS "Users can register for competitions" ON competition_entries;

-- Added any amount to your own cash. Nothing calls it.
REVOKE ALL ON FUNCTION adjust_cash_balance(uuid, numeric) FROM PUBLIC, anon, authenticated;

-- ===== Validated operations =====

-- Admin, the class's teacher, or nobody.
CREATE OR REPLACE FUNCTION manages_group(p_group_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT is_admin() OR EXISTS (
    SELECT 1 FROM groups g WHERE g.id = p_group_id AND is_teacher_of_class(g.class_id));
$$;

-- A new $100,000 personal portfolio, unless an active one exists.
-- Admins may name another user.
CREATE OR REPLACE FUNCTION ensure_personal_portfolio(p_user_id uuid DEFAULT NULL)
RETURNS portfolios LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  target uuid := COALESCE(p_user_id, auth.uid());
  p portfolios%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  IF target <> auth.uid() AND NOT is_admin() THEN RAISE EXCEPTION 'Not authorized'; END IF;
  -- Two concurrent calls must not both insert.
  PERFORM pg_advisory_xact_lock(hashtext(target::text));

  SELECT * INTO p FROM portfolios
   WHERE owner_type = 'user' AND owner_id = target AND COALESCE(status, 'active') = 'active'
   ORDER BY created_at LIMIT 1;
  IF p.id IS NULL THEN
    INSERT INTO portfolios (owner_type, owner_id, name, starting_cash, cash_balance, allow_reset, is_public)
    VALUES ('user', target, 'My Portfolio', 100000, 100000, true, true)
    RETURNING * INTO p;
  END IF;
  RETURN p;
END;
$$;

-- The group's first fund, funded from the class settings.
CREATE OR REPLACE FUNCTION ensure_group_portfolio(p_group_id uuid)
RETURNS portfolios LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  p portfolios%ROWTYPE;
  cash numeric;
  resettable boolean;
BEGIN
  IF auth.uid() IS NULL OR NOT manages_group(p_group_id) THEN RAISE EXCEPTION 'Not authorized'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext(p_group_id::text));

  SELECT * INTO p FROM portfolios
   WHERE owner_type = 'group' AND owner_id = p_group_id
   ORDER BY fund_number, created_at LIMIT 1;
  IF p.id IS NULL THEN
    SELECT COALESCE(c.starting_cash, 100000), COALESCE(c.allow_reset, false) INTO cash, resettable
      FROM groups g JOIN classes c ON c.id = g.class_id WHERE g.id = p_group_id;
    INSERT INTO portfolios (owner_type, owner_id, starting_cash, cash_balance, fund_starting_cash, allow_reset)
    VALUES ('group', p_group_id, cash, cash, cash, resettable)
    RETURNING * INTO p;
  END IF;
  RETURN p;
END;
$$;

-- Teacher bonus or deduction. Starting cash moves with it, so returns do not.
CREATE OR REPLACE FUNCTION award_cash(p_portfolio_id uuid, p_amount numeric)
RETURNS numeric LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  p portfolios%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  IF p_amount IS NULL OR p_amount = 0 OR abs(p_amount) > 1000000000 OR p_amount = 'NaN'::numeric THEN
    RAISE EXCEPTION 'Invalid amount';
  END IF;
  SELECT * INTO p FROM portfolios WHERE id = p_portfolio_id FOR UPDATE;
  IF p.id IS NULL THEN RAISE EXCEPTION 'Portfolio not found'; END IF;
  IF NOT (is_admin()
          OR (p.owner_type = 'group' AND manages_group(p.owner_id))
          OR (p.owner_type = 'user' AND teaches_user(p.owner_id))) THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;
  IF p.cash_balance + p_amount < 0 THEN RAISE EXCEPTION 'Insufficient cash balance'; END IF;

  UPDATE portfolios
     SET cash_balance = cash_balance + p_amount,
         starting_cash = COALESCE(starting_cash, 100000) + p_amount
   WHERE id = p.id;
  RETURN p.cash_balance + p_amount;
END;
$$;

-- After a class's starting cash changes, re-fund first funds nobody has used.
CREATE OR REPLACE FUNCTION apply_class_starting_cash(p_class_id uuid)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  cash numeric;
  n integer;
BEGIN
  IF auth.uid() IS NULL OR NOT (is_admin() OR is_teacher_of_class(p_class_id)) THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;
  SELECT starting_cash INTO cash FROM classes WHERE id = p_class_id;
  IF cash IS NULL OR cash <= 0 THEN RETURN 0; END IF;

  UPDATE portfolios p
     SET starting_cash = cash, cash_balance = cash, fund_starting_cash = cash
   WHERE p.owner_type = 'group'
     AND p.owner_id IN (SELECT id FROM groups WHERE class_id = p_class_id)
     AND COALESCE(p.status, 'active') = 'active'
     AND COALESCE(p.fund_number, 1) = 1
     AND p.cash_balance = p.starting_cash
     AND NOT EXISTS (SELECT 1 FROM holdings h WHERE h.portfolio_id = p.id);
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END;
$$;

-- Hide, show, trash ('closed') or restore ('active') one fund across a class.
CREATE OR REPLACE FUNCTION set_class_fund_state(
  p_class_id uuid, p_fund_number integer, p_hidden boolean DEFAULT NULL, p_status text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT (is_admin() OR is_teacher_of_class(p_class_id)) THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;
  IF p_status IS NOT NULL AND p_status NOT IN ('active', 'closed') THEN
    RAISE EXCEPTION 'Invalid status';
  END IF;

  UPDATE portfolios
     SET hidden = COALESCE(p_hidden, CASE WHEN p_status = 'closed' THEN true ELSE hidden END),
         status = COALESCE(p_status, status),
         closed_at = CASE p_status WHEN 'closed' THEN now() WHEN 'active' THEN NULL ELSE closed_at END
   WHERE owner_type = 'group'
     AND owner_id IN (SELECT id FROM groups WHERE class_id = p_class_id)
     AND fund_number = p_fund_number;
END;
$$;

-- Before a group is deleted: clear its holdings and retire its funds.
-- Rows and trade history are kept.
CREATE OR REPLACE FUNCTION retire_group_portfolios(p_group_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT manages_group(p_group_id) THEN RAISE EXCEPTION 'Not authorized'; END IF;
  DELETE FROM holdings WHERE portfolio_id IN
    (SELECT id FROM portfolios WHERE owner_type = 'group' AND owner_id = p_group_id);
  UPDATE portfolios SET status = 'closed', closed_at = now(), hidden = true
   WHERE owner_type = 'group' AND owner_id = p_group_id;
END;
$$;

-- Admin tools.
CREATE OR REPLACE FUNCTION admin_reset_portfolio(p_portfolio_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT is_admin() THEN RAISE EXCEPTION 'Not authorized'; END IF;
  DELETE FROM holdings WHERE portfolio_id = p_portfolio_id;
  DELETE FROM trades WHERE portfolio_id = p_portfolio_id;
  DELETE FROM benchmark_holdings WHERE portfolio_id = p_portfolio_id;
  DELETE FROM benchmark_trades WHERE portfolio_id = p_portfolio_id;
  UPDATE portfolios SET cash_balance = starting_cash WHERE id = p_portfolio_id;
END;
$$;

CREATE OR REPLACE FUNCTION admin_set_cash(p_portfolio_id uuid, p_cash numeric)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT is_admin() THEN RAISE EXCEPTION 'Not authorized'; END IF;
  IF p_cash IS NULL OR p_cash < 0 OR p_cash > 1000000000 OR p_cash = 'NaN'::numeric THEN
    RAISE EXCEPTION 'Invalid amount';
  END IF;
  UPDATE portfolios SET cash_balance = p_cash WHERE id = p_portfolio_id;
END;
$$;

-- Reset (p_close false) or close a portfolio. Called only by /api/portfolio,
-- which supplies live prices for the history snapshot.
CREATE OR REPLACE FUNCTION restart_portfolio_as_user(
  p_user_id uuid, p_portfolio_id uuid, p_close boolean, p_prices jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  p portfolios%ROWTYPE;
  is_boss boolean;
  held jsonb;
  total numeric;
  start numeric;
  new_id uuid;
BEGIN
  SELECT * INTO p FROM portfolios WHERE id = p_portfolio_id FOR UPDATE;
  IF p.id IS NULL THEN RAISE EXCEPTION 'Portfolio not found'; END IF;

  SELECT EXISTS (SELECT 1 FROM profiles WHERE id = p_user_id AND role = 'admin')
      OR (p.owner_type = 'group' AND EXISTS (
            SELECT 1 FROM groups g JOIN classes c ON c.id = g.class_id
              JOIN profiles pr ON pr.id = c.teacher_id
             WHERE g.id = p.owner_id AND c.teacher_id = p_user_id AND pr.role IN ('teacher', 'admin')))
    INTO is_boss;

  IF p_close THEN
    IF p.owner_type <> 'user' THEN RAISE EXCEPTION 'Can only close personal portfolios'; END IF;
    IF p.owner_id IS DISTINCT FROM p_user_id THEN RAISE EXCEPTION 'Not authorized'; END IF;
    IF p.status = 'closed' THEN RAISE EXCEPTION 'Portfolio is already closed'; END IF;
  ELSE
    IF NOT (is_boss
            OR (p.owner_type IN ('user', 'competition') AND p.owner_id = p_user_id)
            OR (p.owner_type = 'group' AND EXISTS (
                  SELECT 1 FROM class_memberships m WHERE m.group_id = p.owner_id AND m.user_id = p_user_id))) THEN
      RAISE EXCEPTION 'Not authorized';
    END IF;
    IF p.status = 'closed' THEN RAISE EXCEPTION 'Portfolio is closed'; END IF;
    IF p.owner_type <> 'user' AND NOT COALESCE(p.allow_reset, false)
       AND NOT (p.cash_balance = 0 AND NOT EXISTS (SELECT 1 FROM holdings WHERE portfolio_id = p.id)) THEN
      RAISE EXCEPTION 'Portfolio reset is not allowed';
    END IF;
  END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'ticker', h.ticker, 'shares', h.shares, 'avg_cost', h.avg_cost,
           'currentPrice', COALESCE((p_prices ->> h.ticker)::numeric, h.avg_cost),
           'marketValue', h.shares * COALESCE((p_prices ->> h.ticker)::numeric, h.avg_cost))), '[]'::jsonb),
         COALESCE(sum(h.shares * COALESCE((p_prices ->> h.ticker)::numeric, h.avg_cost)), 0)
    INTO held, total
    FROM holdings h WHERE h.portfolio_id = p.id;

  start := COALESCE(NULLIF(p.starting_cash, 0), 100000);
  total := total + p.cash_balance;

  INSERT INTO portfolio_snapshots
    (portfolio_id, snapshot_type, cash_balance, starting_cash, total_value, return_pct, holdings)
  VALUES (p.id, CASE WHEN p_close THEN 'close' ELSE 'reset' END,
          p.cash_balance, start, total, (total - start) / start * 100, held);

  DELETE FROM holdings WHERE portfolio_id = p.id;
  DELETE FROM benchmark_holdings WHERE portfolio_id = p.id;
  UPDATE pending_trade_orders SET status = 'failed', processed_at = now(), error_message = 'Portfolio was reset or closed'
   WHERE portfolio_id = p.id AND status IN ('queued', 'processing');

  IF p_close THEN
    UPDATE portfolios SET status = 'closed', closed_at = now(), cash_balance = 0 WHERE id = p.id;
    INSERT INTO portfolios (owner_type, owner_id, name, starting_cash, cash_balance, allow_reset, is_public)
    VALUES ('user', p.owner_id, 'My Portfolio', 100000, 100000, true, true)
    RETURNING id INTO new_id;
  ELSE
    IF p.owner_type = 'user' THEN
      DELETE FROM trades WHERE portfolio_id = p.id;
      DELETE FROM benchmark_trades WHERE portfolio_id = p.id;
    END IF;
    -- Back to this portfolio's own starting cash, so a reset returns it to 0%.
    UPDATE portfolios SET cash_balance = start, reset_count = COALESCE(reset_count, 0) + 1 WHERE id = p.id;
  END IF;

  RETURN jsonb_build_object('success', true, 'new_portfolio_id', new_id);
END;
$$;

REVOKE ALL ON FUNCTION restart_portfolio_as_user(uuid, uuid, boolean, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION restart_portfolio_as_user(uuid, uuid, boolean, jsonb) TO service_role;

DO $$
DECLARE
  f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'manages_group(uuid)', 'ensure_personal_portfolio(uuid)', 'ensure_group_portfolio(uuid)',
    'award_cash(uuid, numeric)', 'apply_class_starting_cash(uuid)',
    'set_class_fund_state(uuid, integer, boolean, text)', 'retire_group_portfolios(uuid)',
    'admin_reset_portfolio(uuid)', 'admin_set_cash(uuid, numeric)']
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', f);
  END LOOP;
END $$;
