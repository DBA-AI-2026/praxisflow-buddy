CREATE POLICY "Fibu can read invoices"
ON public.invoices FOR SELECT TO authenticated
USING ((select public.has_role((select auth.uid()), 'fibu'::public.app_role)));

CREATE POLICY "Fibu can read commission_payouts"
ON public.commission_payouts FOR SELECT TO authenticated
USING ((select public.has_role((select auth.uid()), 'fibu'::public.app_role)));

CREATE POLICY "Fibu can read fibu_events"
ON public.fibu_events FOR SELECT TO authenticated
USING ((select public.has_role((select auth.uid()), 'fibu'::public.app_role)));

CREATE POLICY "Fibu can read fibu_export_batches"
ON public.fibu_export_batches FOR SELECT TO authenticated
USING ((select public.has_role((select auth.uid()), 'fibu'::public.app_role)));

CREATE POLICY "Fibu can read accounting_costs"
ON public.accounting_costs FOR SELECT TO authenticated
USING ((select public.has_role((select auth.uid()), 'fibu'::public.app_role)));

CREATE POLICY "Fibu can read contracts"
ON public.contracts FOR SELECT TO authenticated
USING ((select public.has_role((select auth.uid()), 'fibu'::public.app_role)));

CREATE POLICY "Fibu can read usage_charges"
ON public.usage_charges FOR SELECT TO authenticated
USING ((select public.has_role((select auth.uid()), 'fibu'::public.app_role)));