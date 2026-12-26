-- Access model (small-apps decisions 19, 20, 21):
-- teacher approval, code-only class joining, private profiles.

-- ===== 19. Teacher accounts need approval =====
-- A pending teacher is its own role, so every existing role = 'teacher' check
-- (RLS, API, UI) already refuses it. Approval = an admin sets role 'teacher'.
-- Existing teachers keep their role.
ALTER TABLE profiles DROP CONSTRAINT IF EXISTS profiles_role_check;
ALTER TABLE profiles ADD CONSTRAINT profiles_role_check
  CHECK (role IN ('student', 'teacher', 'admin', 'pending_teacher'));

CREATE OR REPLACE FUNCTION handle_new_user()
RETURNS trigger AS $$
BEGIN
  INSERT INTO public.profiles (id, email, full_name, avatar_url, role)
  VALUES (
    NEW.id,
    NEW.email,
    COALESCE(NEW.raw_user_meta_data->>'full_name', NEW.email),
    NEW.raw_user_meta_data->>'avatar_url',
    CASE WHEN NEW.raw_user_meta_data->>'role' IN ('teacher', 'pending_teacher')
         THEN 'pending_teacher' ELSE 'student' END
  );
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION guard_profile_privileges()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL OR is_admin() THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.role NOT IN ('student', 'pending_teacher') THEN
      RAISE EXCEPTION 'Not authorized to set this role';
    END IF;
    NEW.email := COALESCE((SELECT u.email FROM auth.users u WHERE u.id = NEW.id), NEW.email);
  ELSIF NEW.role IS DISTINCT FROM OLD.role OR NEW.email IS DISTINCT FROM OLD.email THEN
    RAISE EXCEPTION 'Not authorized to change role or email';
  END IF;

  RETURN NEW;
END;
$$;

-- The signup form runs signed out and cannot read the invite table.
CREATE OR REPLACE FUNCTION check_teacher_invite_code(invite_code text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM teacher_invite_codes
                  WHERE code = upper(invite_code) AND is_used IS NOT TRUE
                    AND (expires_at IS NULL OR expires_at > now()));
$$;

-- ===== 20. Membership is the boundary =====
CREATE OR REPLACE FUNCTION is_teacher_of_class(class_uuid uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM classes c JOIN profiles p ON p.id = c.teacher_id
     WHERE c.id = class_uuid AND c.teacher_id = auth.uid() AND p.role IN ('teacher', 'admin')
  );
$$;

CREATE OR REPLACE FUNCTION is_staff()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM profiles WHERE id = auth.uid() AND role IN ('teacher', 'admin'));
$$;

-- Caller teaches a class this user is in.
CREATE OR REPLACE FUNCTION teaches_user(target uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT is_staff() AND EXISTS (
    SELECT 1 FROM class_memberships m JOIN classes c ON c.id = m.class_id
     WHERE m.user_id = target AND c.teacher_id = auth.uid()
  );
$$;

-- Caller and target are in the same class (as classmates, or target teaches it).
CREATE OR REPLACE FUNCTION shares_class(target uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM class_memberships me
     WHERE me.user_id = auth.uid()
       AND (EXISTS (SELECT 1 FROM class_memberships o WHERE o.class_id = me.class_id AND o.user_id = target)
         OR EXISTS (SELECT 1 FROM classes c WHERE c.id = me.class_id AND c.teacher_id = target))
  );
$$;

-- Classes: only your own are readable. Joining goes through join_class().
DROP POLICY IF EXISTS "Anyone authenticated can read class by code" ON classes;
DROP POLICY IF EXISTS "Teachers can manage all classes" ON classes;
CREATE POLICY "Teachers can manage all classes" ON classes
  USING ((teacher_id = auth.uid() AND is_staff()) OR is_admin())
  WITH CHECK ((teacher_id = auth.uid() AND is_staff()) OR is_admin());

DROP POLICY IF EXISTS "Teachers full access to groups" ON groups;

-- Join codes: random, assigned by the database, changed only by rotating.
CREATE OR REPLACE FUNCTION gen_class_code()
RETURNS text LANGUAGE plpgsql VOLATILE SET search_path = public, extensions AS $$
DECLARE
  alphabet constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  bytes bytea;
  out text;
BEGIN
  LOOP
    bytes := gen_random_bytes(10);
    out := '';
    FOR i IN 0..9 LOOP
      out := out || substr(alphabet, (get_byte(bytes, i) % length(alphabet)) + 1, 1);
    END LOOP;
    out := substr(out, 1, 5) || '-' || substr(out, 6, 5);
    EXIT WHEN NOT EXISTS (SELECT 1 FROM classes WHERE code = out);
  END LOOP;
  RETURN out;
END;
$$;

CREATE OR REPLACE FUNCTION guard_class_code()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.code := gen_class_code();
  ELSIF NEW.code IS DISTINCT FROM OLD.code
        AND current_setting('app.rotating_class_code', true) IS DISTINCT FROM 'on' THEN
    RAISE EXCEPTION 'Class codes change only by rotating them';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS guard_class_code ON classes;
CREATE TRIGGER guard_class_code BEFORE INSERT OR UPDATE ON classes
  FOR EACH ROW EXECUTE FUNCTION guard_class_code();

CREATE OR REPLACE FUNCTION rotate_class_code(p_class_id uuid)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  new_code text;
BEGIN
  IF NOT (is_teacher_of_class(p_class_id) OR is_admin()) THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;
  PERFORM set_config('app.rotating_class_code', 'on', true);
  UPDATE classes SET code = gen_class_code() WHERE id = p_class_id RETURNING code INTO new_code;
  PERFORM set_config('app.rotating_class_code', 'off', true);
  RETURN new_code;
END;
$$;

-- The old codes were short, or picked in the browser with Math.random().
SELECT set_config('app.rotating_class_code', 'on', true);
UPDATE classes SET code = gen_class_code();
SELECT set_config('app.rotating_class_code', 'off', true);

-- Memberships: only join_class() (or an admin) creates one. A teacher may move
-- or remove members of their own class, never add or re-point them.
DROP POLICY IF EXISTS "Users can insert own membership" ON class_memberships;
DROP POLICY IF EXISTS "Teachers can manage memberships in their classes" ON class_memberships;
CREATE POLICY "Admins manage memberships" ON class_memberships
  USING (is_admin()) WITH CHECK (is_admin());
CREATE POLICY "Teachers read memberships in their classes" ON class_memberships
  FOR SELECT USING (is_teacher_of_class(class_id));
CREATE POLICY "Teachers update memberships in their classes" ON class_memberships
  FOR UPDATE USING (is_teacher_of_class(class_id)) WITH CHECK (is_teacher_of_class(class_id));
CREATE POLICY "Teachers remove members from their classes" ON class_memberships
  FOR DELETE USING (is_teacher_of_class(class_id));

CREATE OR REPLACE FUNCTION guard_membership_identity()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL OR is_admin() THEN
    RETURN NEW;
  END IF;
  IF NEW.user_id IS DISTINCT FROM OLD.user_id OR NEW.class_id IS DISTINCT FROM OLD.class_id THEN
    RAISE EXCEPTION 'Not authorized to move a membership';
  END IF;
  IF NEW.group_id IS NOT NULL AND NOT EXISTS
     (SELECT 1 FROM groups g WHERE g.id = NEW.group_id AND g.class_id = NEW.class_id) THEN
    RAISE EXCEPTION 'That group is not in this class';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS guard_membership_identity ON class_memberships;
CREATE TRIGGER guard_membership_identity BEFORE UPDATE ON class_memberships
  FOR EACH ROW EXECUTE FUNCTION guard_membership_identity();

CREATE OR REPLACE FUNCTION join_class(p_code text, p_group_id uuid DEFAULT NULL, p_new_group_name text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  me profiles%ROWTYPE;
  cls classes%ROWTYPE;
  inv class_invites%ROWTYPE;
  gid uuid;
  cash numeric;
BEGIN
  SELECT * INTO me FROM profiles WHERE id = auth.uid();
  IF me.id IS NULL OR COALESCE(me.is_disabled, false) THEN
    RAISE EXCEPTION 'Not logged in';
  END IF;
  SELECT * INTO cls FROM classes WHERE code = upper(trim(p_code));
  IF cls.id IS NULL THEN
    RAISE EXCEPTION 'Invalid class code';
  END IF;
  IF EXISTS (SELECT 1 FROM blocked_emails WHERE class_id = cls.id AND lower(email) = lower(me.email)) THEN
    RAISE EXCEPTION 'You have been removed from this class and cannot rejoin.';
  END IF;
  IF EXISTS (SELECT 1 FROM class_memberships WHERE class_id = cls.id AND user_id = me.id) THEN
    RAISE EXCEPTION 'You are already in this class.';
  END IF;

  SELECT * INTO inv FROM class_invites
   WHERE class_id = cls.id AND lower(email) = lower(me.email) AND status = 'pending' LIMIT 1;
  IF inv.group_name IS NOT NULL THEN
    SELECT id INTO gid FROM groups WHERE class_id = cls.id AND lower(name) = lower(inv.group_name) LIMIT 1;
  END IF;

  IF gid IS NULL AND cls.group_mode IS DISTINCT FROM 'teacher_assign' THEN
    IF NULLIF(trim(p_new_group_name), '') IS NOT NULL THEN
      INSERT INTO groups (class_id, name) VALUES (cls.id, trim(p_new_group_name)) RETURNING id INTO gid;
      cash := COALESCE(cls.starting_cash, 100000);
      INSERT INTO portfolios (owner_type, owner_id, starting_cash, cash_balance, fund_starting_cash, allow_reset)
      VALUES ('group', gid, cash, cash, cash, COALESCE(cls.allow_reset, false));
    ELSIF p_group_id IS NOT NULL THEN
      SELECT id INTO gid FROM groups WHERE id = p_group_id AND class_id = cls.id;
      IF gid IS NULL THEN
        RAISE EXCEPTION 'That group is not in this class';
      END IF;
    END IF;
  END IF;

  INSERT INTO class_memberships (user_id, class_id, group_id) VALUES (me.id, cls.id, gid);

  IF NOT EXISTS (SELECT 1 FROM portfolios WHERE owner_type = 'user' AND owner_id = me.id) THEN
    INSERT INTO portfolios (owner_type, owner_id, starting_cash, cash_balance, allow_reset)
    VALUES ('user', me.id, 100000, 100000, true);
  END IF;

  IF inv.id IS NOT NULL THEN
    UPDATE class_invites SET status = 'joined', joined_at = now() WHERE id = inv.id;
  END IF;

  RETURN jsonb_build_object('class_id', cls.id, 'group_id', gid);
END;
$$;

CREATE OR REPLACE FUNCTION find_class_invite_by_email(lookup_email text)
RETURNS TABLE(id uuid, class_id uuid, email text, full_name text, class_name text, class_code text, group_name text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  caller_email text;
BEGIN
  SELECT u.email INTO caller_email FROM auth.users u WHERE u.id = auth.uid();
  IF caller_email IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  RETURN QUERY
    SELECT ci.id, ci.class_id, ci.email, ci.full_name, c.class_name, c.code, ci.group_name
    FROM class_invites ci
    JOIN classes c ON c.id = ci.class_id
    WHERE lower(ci.email) = lower(lookup_email)
      AND ci.status = 'pending'
      AND (lower(lookup_email) = lower(caller_email) OR is_teacher_of_class(c.id) OR is_admin());
END;
$$;

CREATE OR REPLACE FUNCTION mark_invite_joined(invite_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  caller_email text;
BEGIN
  SELECT u.email INTO caller_email FROM auth.users u WHERE u.id = auth.uid();
  IF caller_email IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;
  UPDATE class_invites ci SET status = 'joined', joined_at = now()
   WHERE ci.id = invite_id
     AND (lower(ci.email) = lower(caller_email) OR is_teacher_of_class(ci.class_id) OR is_admin());
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invite not found or not authorized';
  END IF;
END;
$$;

DROP POLICY IF EXISTS "Anyone can check blocked emails for their class" ON blocked_emails;
CREATE POLICY "Users see blocks on their own email" ON blocked_emails
  FOR SELECT USING (lower(email) = lower(auth.email()));

DROP POLICY IF EXISTS "Portfolio insert for owners" ON portfolios;
CREATE POLICY "Portfolio insert for owners" ON portfolios FOR INSERT WITH CHECK (
  (owner_type IN ('user', 'competition') AND owner_id = auth.uid())
  OR (owner_type = 'group' AND EXISTS (
        SELECT 1 FROM groups g WHERE g.id = portfolios.owner_id
          AND (is_member_of_class(g.class_id) OR is_teacher_of_class(g.class_id))))
  OR is_admin()
);

-- Teachers reached any group's cash. Own-portfolio rules are unchanged (decision 23).
CREATE OR REPLACE FUNCTION adjust_cash_balance(p_portfolio_id uuid, p_delta numeric)
RETURNS numeric LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  new_balance numeric;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  IF NOT is_admin() AND NOT EXISTS (
    SELECT 1 FROM portfolios p WHERE p.id = p_portfolio_id AND (
      (p.owner_type = 'user' AND p.owner_id = auth.uid())
      OR (p.owner_type = 'group' AND (
            EXISTS (SELECT 1 FROM class_memberships cm WHERE cm.group_id = p.owner_id AND cm.user_id = auth.uid())
            OR EXISTS (SELECT 1 FROM groups g WHERE g.id = p.owner_id AND is_teacher_of_class(g.class_id))))
    )
  ) THEN
    RAISE EXCEPTION 'Not authorized to update this portfolio';
  END IF;

  UPDATE portfolios SET cash_balance = cash_balance + p_delta
   WHERE id = p_portfolio_id RETURNING cash_balance INTO new_balance;

  IF new_balance IS NULL THEN
    RAISE EXCEPTION 'Portfolio not found';
  END IF;
  IF new_balance < 0 THEN
    RAISE EXCEPTION 'Insufficient cash balance';
  END IF;
  RETURN new_balance;
END;
$$;

DROP POLICY IF EXISTS "Students can send messages" ON messages;
DROP POLICY IF EXISTS "Teachers and admins can send messages" ON messages;
CREATE POLICY "Send messages inside your own class" ON messages FOR INSERT WITH CHECK (
  sender_id = auth.uid() AND (
    is_admin()
    OR is_teacher_of_class(class_id)
    OR (is_member_of_class(class_id) AND (
          (recipient_type = 'group' AND EXISTS (SELECT 1 FROM class_memberships m
              WHERE m.user_id = auth.uid() AND m.class_id = messages.class_id AND m.group_id = messages.recipient_id))
          OR (recipient_type = 'user' AND EXISTS (SELECT 1 FROM classes c
              WHERE c.id = messages.class_id AND c.teacher_id = messages.recipient_id))))
  )
);
DROP POLICY IF EXISTS "Teachers and admins can read all messages" ON messages;
CREATE POLICY "Teachers and admins can read all messages" ON messages
  FOR SELECT USING (is_admin() OR is_teacher_of_class(class_id));

DROP POLICY IF EXISTS "Teachers can manage student_nudges" ON student_nudges;
CREATE POLICY "Teachers can manage student_nudges" ON student_nudges
  USING (is_teacher_of_class(class_id) OR is_admin())
  WITH CHECK (is_teacher_of_class(class_id) OR is_admin());

-- ===== 21. Profiles private by default =====
ALTER TABLE profiles ALTER COLUMN is_public SET DEFAULT false;
UPDATE profiles SET is_public = false WHERE is_public IS DISTINCT FROM false;

CREATE OR REPLACE FUNCTION profile_is_public(target uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM profiles WHERE id = target AND is_public);
$$;

-- Whole rows (email, date of birth, parent email): yourself, your teacher, admins.
-- Signed-out visitors keep the display-column grant from 063, opted-in rows only.
DROP POLICY IF EXISTS "Public profiles are readable by anyone" ON profiles;
CREATE POLICY "Public profiles are readable by anyone" ON profiles
  FOR SELECT TO anon USING (is_public);

-- Everyone else reads other people through this view: no contact or birth data.
CREATE OR REPLACE VIEW profile_cards AS
  SELECT p.id, p.full_name, p.username, p.avatar_url, p.role, p.is_public, p.created_at,
         CASE WHEN p.is_public OR p.id = auth.uid() THEN p.bio END AS bio,
         CASE WHEN p.is_public OR p.id = auth.uid() THEN p.investment_philosophy END AS investment_philosophy
    FROM profiles p
   WHERE p.is_public OR p.id = auth.uid() OR is_admin() OR shares_class(p.id) OR teaches_user(p.id)
      OR (auth.uid() IS NOT NULL AND EXISTS (
            SELECT 1 FROM competition_entries e JOIN competitions c ON c.id = e.competition_id
             WHERE e.user_id = p.id AND c.is_public));
REVOKE ALL ON profile_cards FROM PUBLIC, anon, authenticated;
GRANT SELECT ON profile_cards TO anon, authenticated, service_role;

-- "Public" portfolio data now needs the owner's profile to be public too.
CREATE OR REPLACE FUNCTION is_public_portfolio(pid uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM portfolios p
     WHERE p.id = pid AND p.owner_type IN ('user', 'competition')
       AND (p.is_public OR p.visibility = 'public') AND profile_is_public(p.owner_id)
  );
$$;

-- A member's own portfolio: their teacher sees it; classmates see it if shared.
CREATE OR REPLACE FUNCTION is_class_portfolio(pid uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM portfolios p
     WHERE p.id = pid AND p.owner_type = 'user'
       AND (teaches_user(p.owner_id)
            OR ((p.is_public OR p.visibility IN ('public', 'group')) AND shares_class(p.owner_id)))
  );
$$;

DROP POLICY IF EXISTS "Public portfolios are readable by anyone" ON portfolios;
CREATE POLICY "Public portfolios are readable by anyone" ON portfolios
  FOR SELECT USING (is_public_portfolio(id));
CREATE POLICY "Class can read member portfolios" ON portfolios
  FOR SELECT TO authenticated USING (is_class_portfolio(id));

DO $$
DECLARE
  t record;
BEGIN
  FOR t IN SELECT * FROM (VALUES
      ('holdings', 'Public holdings are readable'),
      ('trades', 'Public trades are readable'),
      ('benchmark_holdings', 'Public benchmark holdings are readable'),
      ('benchmark_trades', 'Public benchmark trades are readable'),
      ('portfolio_snapshots', NULL)
    ) AS v(tbl, pub)
  LOOP
    IF t.pub IS NOT NULL THEN
      EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t.pub, t.tbl);
      EXECUTE format('CREATE POLICY %I ON %I FOR SELECT USING (is_public_portfolio(portfolio_id))', t.pub, t.tbl);
    END IF;
    EXECUTE format('CREATE POLICY "Class can read member rows" ON %I FOR SELECT TO authenticated USING (is_class_portfolio(portfolio_id))', t.tbl);
  END LOOP;
END $$;

DROP POLICY IF EXISTS "Portfolio resets follow portfolio access" ON portfolio_resets;
CREATE POLICY "Portfolio resets follow portfolio access" ON portfolio_resets FOR SELECT USING (
  is_admin()
  OR EXISTS (SELECT 1 FROM portfolios p WHERE p.id = portfolio_id AND p.owner_type = 'user' AND p.owner_id = auth.uid())
  OR (kept_visible AND (is_public_portfolio(portfolio_id) OR is_class_portfolio(portfolio_id)))
);

DROP POLICY IF EXISTS "Public theses are readable by anyone" ON investment_theses;
CREATE POLICY "Public theses are readable by anyone" ON investment_theses FOR SELECT USING (
  user_id = auth.uid() OR is_admin()
  OR (is_public AND (profile_is_public(user_id) OR shares_class(user_id) OR teaches_user(user_id)))
);

-- This view ran with its owner's rights and handed names, bios and balances to
-- anyone. The signed-out leaderboard is now /api/public-leaderboard.
REVOKE ALL ON public_leaderboard FROM PUBLIC, anon, authenticated;
