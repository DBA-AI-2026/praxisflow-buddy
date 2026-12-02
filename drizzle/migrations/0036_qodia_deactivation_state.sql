-- Phase B / Schritt A: database-only deactivation state; no provider calls.
-- No proven manual deactivation dates were found. Approved fallback: 02.12.2026
-- (Europe/Berlin calendar day, stored as midnight with explicit UTC offset).
ALTER TABLE public.contract_provider_status
  ADD COLUMN qodia_deactivation_status text,
  ADD COLUMN qodia_deactivation_attempted_at timestamptz,
  ADD COLUMN qodia_deactivated_at timestamptz,
  ADD COLUMN qodia_deactivation_error text;

ALTER TABLE public.contract_provider_status
  ADD CONSTRAINT cps_qodia_deactivation_status_allowed CHECK (
    qodia_deactivation_status IS NULL OR
    qodia_deactivation_status IN ('pending', 'sent', 'failed', 'manual', 'not_applicable')
  );

-- Backfill only the two explicitly approved contracts; fail closed on identity drift.
DO $backfill$
DECLARE target record; matched integer;
BEGIN
  FOR target IN SELECT * FROM (VALUES
    ('bb838227-d725-41f0-80f0-9386a28e4c2a'::uuid, 'HFX-I01130'),
    ('fa68476d-a92d-4035-9cf0-eb49e7906a56'::uuid, 'HFX-I01216')
  ) AS approved(contract_id, hfx)
  LOOP
    SELECT count(*) INTO matched FROM public.contracts
      WHERE id = target.contract_id AND hfx_customer_number = target.hfx AND status = 'beendet';
    IF matched <> 1 THEN
      RAISE EXCEPTION 'Approved deactivation backfill contract mismatch: %', target.hfx;
    END IF;
    INSERT INTO public.contract_provider_status (contract_id, provider)
      VALUES (target.contract_id, 'qodia')
      ON CONFLICT (contract_id, provider) DO NOTHING;
    UPDATE public.contract_provider_status SET
      qodia_deactivation_status = 'manual',
      qodia_deactivated_at = TIMESTAMPTZ '2026-12-02 00:00:00+01'
      WHERE contract_id = target.contract_id AND provider = 'qodia';
    GET DIAGNOSTICS matched = ROW_COUNT;
    IF matched <> 1 THEN
      RAISE EXCEPTION 'Approved deactivation backfill provider mismatch: %', target.hfx;
    END IF;
  END LOOP;
END;
$backfill$;

-- RLS governs rows, not individual columns. Preserve every existing row policy.
ALTER TABLE public.contract_provider_status ENABLE ROW LEVEL SECURITY;
-- A table-wide grant would override any column-level revocation. Replace only
-- anon/authenticated table-wide INSERT/UPDATE with grants on the original columns.
REVOKE INSERT, UPDATE ON public.contract_provider_status FROM PUBLIC, anon, authenticated;
DO $column_grants$
DECLARE original_columns text;
BEGIN
  SELECT string_agg(quote_ident(attname), ', ' ORDER BY attnum) INTO original_columns
  FROM pg_attribute WHERE attrelid = 'public.contract_provider_status'::regclass
    AND attnum > 0 AND NOT attisdropped
    AND attname NOT IN ('qodia_deactivation_status', 'qodia_deactivation_attempted_at',
      'qodia_deactivated_at', 'qodia_deactivation_error');
  EXECUTE format('GRANT INSERT (%s), UPDATE (%s) ON public.contract_provider_status TO anon, authenticated',
    original_columns, original_columns);
END;
$column_grants$;
GRANT INSERT, UPDATE ON public.contract_provider_status TO service_role;

-- Defense in depth: check the actual PostgreSQL execution role, not user claims
-- or app_role. Also prevents indirect writes from security-definer entry points.
CREATE FUNCTION public.guard_qodia_deactivation_fields()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = public
AS $guard$
DECLARE protected_changed boolean;
BEGIN
  IF current_user = 'service_role' THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    protected_changed := NEW.qodia_deactivation_status IS NOT NULL
      OR NEW.qodia_deactivation_attempted_at IS NOT NULL
      OR NEW.qodia_deactivated_at IS NOT NULL
      OR NEW.qodia_deactivation_error IS NOT NULL;
  ELSIF TG_OP = 'DELETE' THEN
    protected_changed := OLD.qodia_deactivation_status IS NOT NULL
      OR OLD.qodia_deactivation_attempted_at IS NOT NULL
      OR OLD.qodia_deactivated_at IS NOT NULL
      OR OLD.qodia_deactivation_error IS NOT NULL;
  ELSE
    protected_changed := ROW(NEW.qodia_deactivation_status, NEW.qodia_deactivation_attempted_at,
      NEW.qodia_deactivated_at, NEW.qodia_deactivation_error)
      IS DISTINCT FROM ROW(OLD.qodia_deactivation_status, OLD.qodia_deactivation_attempted_at,
        OLD.qodia_deactivated_at, OLD.qodia_deactivation_error);
    -- A protected result must not be moved to another contract/provider via old columns.
    IF ROW(NEW.contract_id, NEW.provider) IS DISTINCT FROM ROW(OLD.contract_id, OLD.provider)
      AND (OLD.qodia_deactivation_status IS NOT NULL OR OLD.qodia_deactivation_attempted_at IS NOT NULL
        OR OLD.qodia_deactivated_at IS NOT NULL OR OLD.qodia_deactivation_error IS NOT NULL) THEN
      protected_changed := true;
    END IF;
  END IF;
  IF protected_changed THEN
    RAISE EXCEPTION 'Qodia deactivation fields are writable only by service_role' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$guard$;
REVOKE ALL ON FUNCTION public.guard_qodia_deactivation_fields() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.guard_qodia_deactivation_fields() TO service_role;
CREATE TRIGGER trg_guard_qodia_deactivation_fields
  BEFORE INSERT OR UPDATE OR DELETE ON public.contract_provider_status
  FOR EACH ROW EXECUTE FUNCTION public.guard_qodia_deactivation_fields();
COMMENT ON COLUMN public.contract_provider_status.qodia_deactivation_status IS
  'Service-role-only deactivation state; NULL means not evaluated. No provider call is performed by this migration.';
COMMENT ON COLUMN public.contract_provider_status.qodia_deactivation_attempted_at IS
  'Service-role-only timestamp of the last deactivation attempt.';
COMMENT ON COLUMN public.contract_provider_status.qodia_deactivated_at IS
  'Service-role-only confirmed manual/provider deactivation timestamp. Phase B initial two manual records use approved fallback day 2026-12-02 Europe/Berlin, not a proven provider timestamp.';
COMMENT ON COLUMN public.contract_provider_status.qodia_deactivation_error IS
  'Service-role-only deactivation error; independent of registration and plan upgrade.';