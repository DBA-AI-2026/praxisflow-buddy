-- Schritt 1: Tabellen, Indizes, RLS und Rechte für hubspot-goae-sync

-- 1) hubspot_sync_settings (genau eine Zeile, per Constraint erzwungen)
CREATE TABLE public.hubspot_sync_settings (
  id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  mode text NOT NULL DEFAULT 'testlauf' CHECK (mode IN ('testlauf', 'aktiv')),
  sync_start_at timestamptz,
  last_run_at timestamptz,
  last_run_ok boolean,
  last_run_error text
);

INSERT INTO public.hubspot_sync_settings (id, mode)
VALUES (1, 'testlauf')
ON CONFLICT (id) DO NOTHING;

-- 2) hubspot_sync_log (eine Zeile je HubSpot-Einsendung)
CREATE TABLE public.hubspot_sync_log (
  conversion_id text PRIMARY KEY,
  form_id text NOT NULL,
  submitted_at timestamptz NOT NULL,
  page_url text,
  email text,
  praxis_name text,
  payload jsonb NOT NULL,
  status text NOT NULL CHECK (
    status IN (
      'vorgemerkt',
      'in_arbeit',
      'gesendet',
      'wartet',
      'abgelehnt',
      'uebersprungen',
      'dublette',
      'aufgegeben'
    )
  ),
  attempts integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz,
  last_attempt_at timestamptz,
  last_http_status integer,
  last_error text,
  hfx_customer_number text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz
);

CREATE INDEX idx_hubspot_sync_log_lower_email ON public.hubspot_sync_log (lower(email));
CREATE INDEX idx_hubspot_sync_log_status ON public.hubspot_sync_log (status);
CREATE INDEX idx_hubspot_sync_log_next_attempt_at ON public.hubspot_sync_log (next_attempt_at);

CREATE TRIGGER update_hubspot_sync_log_updated_at
  BEFORE UPDATE ON public.hubspot_sync_log
  FOR EACH ROW
  EXECUTE FUNCTION public.update_updated_at_column();

-- 3) hubspot_sync_calls (eine Zeile je tatsächlichem Aufruf von capture-lead)
CREATE TABLE public.hubspot_sync_calls (
  id bigserial PRIMARY KEY,
  conversion_id text NOT NULL,
  called_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_hubspot_sync_calls_called_at ON public.hubspot_sync_calls (called_at);

-- 4) Rechte ausdrücklich einschränken (Standard-GRANTs entziehen)
REVOKE ALL ON TABLE public.hubspot_sync_settings FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.hubspot_sync_log FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.hubspot_sync_calls FROM PUBLIC, anon, authenticated;
REVOKE ALL ON SEQUENCE public.hubspot_sync_calls_id_seq FROM PUBLIC, anon, authenticated;

GRANT SELECT ON TABLE public.hubspot_sync_settings TO authenticated;
GRANT SELECT ON TABLE public.hubspot_sync_log TO authenticated;

GRANT ALL ON TABLE public.hubspot_sync_settings TO service_role;
GRANT ALL ON TABLE public.hubspot_sync_log TO service_role;
GRANT ALL ON TABLE public.hubspot_sync_calls TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.hubspot_sync_calls_id_seq TO service_role;

-- 5) RLS aktivieren
ALTER TABLE public.hubspot_sync_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hubspot_sync_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hubspot_sync_calls ENABLE ROW LEVEL SECURITY;

-- 6) Policies (nur admin lesend für settings & log; keine Policy für calls)
CREATE POLICY "Admins can view hubspot sync settings"
  ON public.hubspot_sync_settings
  FOR SELECT
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'::public.app_role));

CREATE POLICY "Admins can view hubspot sync log"
  ON public.hubspot_sync_log
  FOR SELECT
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'::public.app_role));