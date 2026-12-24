-- 1) Sign-up metadata is caller-controlled: it may pick student or teacher, never admin.
CREATE OR REPLACE FUNCTION handle_new_user()
RETURNS trigger AS $$
BEGIN
  INSERT INTO public.profiles (id, email, full_name, avatar_url, role)
  VALUES (
    NEW.id,
    NEW.email,
    COALESCE(NEW.raw_user_meta_data->>'full_name', NEW.email),
    NEW.raw_user_meta_data->>'avatar_url',
    CASE WHEN NEW.raw_user_meta_data->>'role' = 'teacher' THEN 'teacher' ELSE 'student' END
  );
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- 2) The "update own profile" policy covers every column. Only an admin, or
--    server code with no user (service role, migrations), may change role or email.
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
    IF NEW.role = 'admin' THEN
      RAISE EXCEPTION 'Not authorized to set this role';
    END IF;
    NEW.email := COALESCE((SELECT u.email FROM auth.users u WHERE u.id = NEW.id), NEW.email);
  ELSIF NEW.role IS DISTINCT FROM OLD.role OR NEW.email IS DISTINCT FROM OLD.email THEN
    RAISE EXCEPTION 'Not authorized to change role or email';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS guard_profile_privileges ON profiles;
CREATE TRIGGER guard_profile_privileges
  BEFORE INSERT OR UPDATE ON profiles
  FOR EACH ROW EXECUTE FUNCTION guard_profile_privileges();

-- 3) reset_portfolio is SECURITY DEFINER with no ownership check and nothing in
--    the app calls it, so no client role may execute it.
REVOKE ALL ON FUNCTION reset_portfolio(uuid, boolean) FROM PUBLIC, anon, authenticated;

-- 4) "Public profiles are readable by anyone" exposed every column (email, date
--    of birth, parent email, newsletter token) to the anon key. Signed-out
--    visitors get only the display columns the public pages select.
DO $$
DECLARE
  cols text;
BEGIN
  SELECT string_agg(quote_ident(column_name), ', ') INTO cols
    FROM information_schema.columns
   WHERE table_schema = 'public' AND table_name = 'profiles'
     AND column_name IN ('id', 'full_name', 'username', 'avatar_url', 'bio', 'investment_philosophy',
                         'is_public', 'role', 'created_at', 'follower_count', 'following_count');
  REVOKE SELECT ON public.profiles FROM anon;
  EXECUTE format('GRANT SELECT (%s) ON public.profiles TO anon', cols);
END $$;
