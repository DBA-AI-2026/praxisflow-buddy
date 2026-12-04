export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.1"
  }
  public: {
    Tables: {
      accounting_costs: {
        Row: {
          category: string
          cost_date: string
          created_at: string
          created_by: string | null
          customer_name: string
          description: string | null
          gross_amount: number
          hfx_customer_number: string | null
          id: string
          invoice_reference: string | null
          net_amount: number
          product_name: string | null
          supplier: string
          tax_amount: number
          tax_rate: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          category?: string
          cost_date?: string
          created_at?: string
          created_by?: string | null
          customer_name: string
          description?: string | null
          gross_amount?: number
          hfx_customer_number?: string | null
          id?: string
          invoice_reference?: string | null
          net_amount?: number
          product_name?: string | null
          supplier: string
          tax_amount?: number
          tax_rate?: number
          updated_at?: string
        }
        Update: {
          category?: string
          cost_date?: string
          created_at?: string
          created_by?: string | null
          customer_name?: string
          description?: string | null
          gross_amount?: number
          hfx_customer_number?: string | null
          id?: string
          invoice_reference?: string | null
          net_amount?: number
          product_name?: string | null
          supplier?: string
          tax_amount?: number
          tax_rate?: number
          updated_at?: string
        }
        Relationships: []
      }
      agb_acceptances: {
        Row: {
          accepted_at: string
          agb_version: string
          contract_id: string
          created_at: string
          customer_email: string | null
          customer_name: string | null
          id: string
          ip_address: string | null
          user_agent: string | null
        }
        ComputedFields: never
        Insert: {
          accepted_at?: string
          agb_version?: string
          contract_id: string
          created_at?: string
          customer_email?: string | null
          customer_name?: string | null
          id?: string
          ip_address?: string | null
          user_agent?: string | null
        }
        Update: {
          accepted_at?: string
          agb_version?: string
          contract_id?: string
          created_at?: string
          customer_email?: string | null
          customer_name?: string | null
          id?: string
          ip_address?: string | null
          user_agent?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "agb_acceptances_contract_id_fkey"
            columns: ["contract_id"]
            isOneToOne: false
            referencedRelation: "contracts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agb_acceptances_contract_id_fkey"
            columns: ["contract_id"]
            isOneToOne: false
            referencedRelation: "contracts_public_booking"
            referencedColumns: ["id"]
          },
        ]
      }
      agb_versions: {
        Row: {
          created_at: string
          file_name: string | null
          id: string
          is_current: boolean
          product_id: string
          storage_path: string
          uploaded_at: string
          uploaded_by: string | null
          version: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          file_name?: string | null
          id?: string
          is_current?: boolean
          product_id: string
          storage_path: string
          uploaded_at?: string
          uploaded_by?: string | null
          version: number
        }
        Update: {
          created_at?: string
          file_name?: string | null
          id?: string
          is_current?: boolean
          product_id?: string
          storage_path?: string
          uploaded_at?: string
          uploaded_by?: string | null
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "agb_versions_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      app_settings: {
        Row: {
          created_at: string
          key: string
          updated_at: string
          updated_by: string | null
          value: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          key: string
          updated_at?: string
          updated_by?: string | null
          value: NonNullable<Json>
        }
        Update: {
          created_at?: string
          key?: string
          updated_at?: string
          updated_by?: string | null
          value?: NonNullable<Json>
        }
        Relationships: []
      }
      audit_logs: {
        Row: {
          action: string
          created_at: string
          details: string | null
          id: string
          ip_address: string | null
          resource_path: string
          success: boolean
          user_agent: string | null
          user_email: string | null
          user_id: string | null
          user_role: string | null
        }
        ComputedFields: never
        Insert: {
          action: string
          created_at?: string
          details?: string | null
          id?: string
          ip_address?: string | null
          resource_path: string
          success?: boolean
          user_agent?: string | null
          user_email?: string | null
          user_id?: string | null
          user_role?: string | null
        }
        Update: {
          action?: string
          created_at?: string
          details?: string | null
          id?: string
          ip_address?: string | null
          resource_path?: string
          success?: boolean
          user_agent?: string | null
          user_email?: string | null
          user_id?: string | null
          user_role?: string | null
        }
        Relationships: []
      }
      capture_lead_rate: {
        Row: {
          created_at: string
          id: number
          ip_hash: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: never
          ip_hash: string
        }
        Update: {
          created_at?: string
          id?: never
          ip_hash?: string
        }
        Relationships: []
      }
      commission_payouts: {
        Row: {
          approved_at: string | null
          approved_by: string | null
          commission_amount: number
          commission_base_amount: number | null
          commission_rate: number
          commission_role: string | null
          commission_rule_version: string | null
          commission_type: string
          contract_id: string | null
          contract_start_date: string | null
          created_at: string
          exported_at: string | null
          id: string
          invoice_id: string | null
          paid_at: string | null
          payout_trigger: string | null
          pdf_path: string | null
          period_month: string
          product_name: string
          sales_partner_id: string
          sales_partner_name: string
          status: string
        }
        ComputedFields: never
        Insert: {
          approved_at?: string | null
          approved_by?: string | null
          commission_amount?: number
          commission_base_amount?: number | null
          commission_rate?: number
          commission_role?: string | null
          commission_rule_version?: string | null
          commission_type?: string
          contract_id?: string | null
          contract_start_date?: string | null
          created_at?: string
          exported_at?: string | null
          id?: string
          invoice_id?: string | null
          paid_at?: string | null
          payout_trigger?: string | null
          pdf_path?: string | null
          period_month: string
          product_name: string
          sales_partner_id: string
          sales_partner_name: string
          status?: string
        }
        Update: {
          approved_at?: string | null
          approved_by?: string | null
          commission_amount?: number
          commission_base_amount?: number | null
          commission_rate?: number
          commission_role?: string | null
          commission_rule_version?: string | null
          commission_type?: string
          contract_id?: string | null
          contract_start_date?: string | null
          created_at?: string
          exported_at?: string | null
          id?: string
          invoice_id?: string | null
          paid_at?: string | null
          payout_trigger?: string | null
          pdf_path?: string | null
          period_month?: string
          product_name?: string
          sales_partner_id?: string
          sales_partner_name?: string
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "commission_payouts_contract_id_fkey"
            columns: ["contract_id"]
            isOneToOne: false
            referencedRelation: "contracts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "commission_payouts_contract_id_fkey"
            columns: ["contract_id"]
            isOneToOne: false
            referencedRelation: "contracts_public_booking"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "commission_payouts_invoice_id_fkey"
            columns: ["invoice_id"]
            isOneToOne: false
            referencedRelation: "invoices"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "commission_payouts_invoice_id_fkey"
            columns: ["invoice_id"]
            isOneToOne: false
            referencedRelation: "v_combined_fibu_reconciliation"
            referencedColumns: ["record_id"]
          },
          {
            foreignKeyName: "commission_payouts_invoice_id_fkey"
            columns: ["invoice_id"]
            isOneToOne: false
            referencedRelation: "v_invoice_fibu_reconciliation"
            referencedColumns: ["invoice_id"]
          },
        ]
      }
      commission_report_log: {
        Row: {
          created_at: string
          error_message: string | null
          id: string
          mode: string
          period_month: string
          reason: string | null
          recipients: string[]
          row_count: number
          sent_at: string
          status: string
          total_amount: number
          triggered_by: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          error_message?: string | null
          id?: string
          mode: string
          period_month: string
          reason?: string | null
          recipients?: string[]
          row_count?: number
          sent_at?: string
          status: string
          total_amount?: number
          triggered_by?: string | null
        }
        Update: {
          created_at?: string
          error_message?: string | null
          id?: string
          mode?: string
          period_month?: string
          reason?: string | null
          recipients?: string[]
          row_count?: number
          sent_at?: string
          status?: string
          total_amount?: number
          triggered_by?: string | null
        }
        Relationships: []
      }
      commission_role_defaults: {
        Row: {
          commission_type: string
          commission_value: number
          created_at: string
          id: string
          product_name: string
          role: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          commission_type?: string
          commission_value?: number
          created_at?: string
          id?: string
          product_name: string
          role: string
          updated_at?: string
        }
        Update: {
          commission_type?: string
          commission_value?: number
          created_at?: string
          id?: string
          product_name?: string
          role?: string
          updated_at?: string
        }
        Relationships: []
      }
      contract_cases: {
        Row: {
          assigned_to: string | null
          case_number: string
          case_type: string
          contract_id: string | null
          created_at: string
          created_by: string | null
          customer_id: string | null
          id: string
          notes: string | null
          resolved_at: string | null
          status: string
          title: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          assigned_to?: string | null
          case_number?: string
          case_type?: string
          contract_id?: string | null
          created_at?: string
          created_by?: string | null
          customer_id?: string | null
          id?: string
          notes?: string | null
          resolved_at?: string | null
          status?: string
          title?: string | null
          updated_at?: string
        }
        Update: {
          assigned_to?: string | null
          case_number?: string
          case_type?: string
          contract_id?: string | null
          created_at?: string
          created_by?: string | null
          customer_id?: string | null
          id?: string
          notes?: string | null
          resolved_at?: string | null
          status?: string
          title?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "contract_cases_contract_id_fkey"
            columns: ["contract_id"]
            isOneToOne: false
            referencedRelation: "contracts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "contract_cases_contract_id_fkey"
            columns: ["contract_id"]
            isOneToOne: false
            referencedRelation: "contracts_public_booking"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "contract_cases_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["id"]
          },
        ]
      }
      contract_provider_status: {
        Row: {
          auto_overridden_at: string | null
          contract_id: string
          created_at: string
          external_customer_id: string | null
          first_usage_at: string | null
          id: string
          last_sync_at: string | null
          last_usage_at: string | null
          manual_set_at: string | null
          manual_set_by: string | null
          metadata: NonNullable<Json>
          plan_upgrade_attempted_at: string | null
          plan_upgrade_error: string | null
          plan_upgrade_status: string | null
          plan_upgraded_at: string | null
          provider: string
          qodia_deactivated_at: string | null
          qodia_deactivation_attempted_at: string | null
          qodia_deactivation_error: string | null
          qodia_deactivation_status: string | null
          registration_status: Database["public"]["Enums"]["provider_registration_status"]
          submitted_invoice_count_current_month: number
          submitted_invoice_count_total: number
          sync_error_message: string | null
          sync_status: Database["public"]["Enums"]["provider_sync_status"]
          updated_at: string
          usage_status: Database["public"]["Enums"]["provider_usage_status"]
        }
        ComputedFields: never
        Insert: {
          auto_overridden_at?: string | null
          contract_id: string
          created_at?: string
          external_customer_id?: string | null
          first_usage_at?: string | null
          id?: string
          last_sync_at?: string | null
          last_usage_at?: string | null
          manual_set_at?: string | null
          manual_set_by?: string | null
          metadata?: NonNullable<Json>
          plan_upgrade_attempted_at?: string | null
          plan_upgrade_error?: string | null
          plan_upgrade_status?: string | null
          plan_upgraded_at?: string | null
          provider: string
          qodia_deactivated_at?: string | null
          qodia_deactivation_attempted_at?: string | null
          qodia_deactivation_error?: string | null
          qodia_deactivation_status?: string | null
          registration_status?: Database["public"]["Enums"]["provider_registration_status"]
          submitted_invoice_count_current_month?: number
          submitted_invoice_count_total?: number
          sync_error_message?: string | null
          sync_status?: Database["public"]["Enums"]["provider_sync_status"]
          updated_at?: string
          usage_status?: Database["public"]["Enums"]["provider_usage_status"]
        }
        Update: {
          auto_overridden_at?: string | null
          contract_id?: string
          created_at?: string
          external_customer_id?: string | null
          first_usage_at?: string | null
          id?: string
          last_sync_at?: string | null
          last_usage_at?: string | null
          manual_set_at?: string | null
          manual_set_by?: string | null
          metadata?: NonNullable<Json>
          plan_upgrade_attempted_at?: string | null
          plan_upgrade_error?: string | null
          plan_upgrade_status?: string | null
          plan_upgraded_at?: string | null
          provider?: string
          qodia_deactivated_at?: string | null
          qodia_deactivation_attempted_at?: string | null
          qodia_deactivation_error?: string | null
          qodia_deactivation_status?: string | null
          registration_status?: Database["public"]["Enums"]["provider_registration_status"]
          submitted_invoice_count_current_month?: number
          submitted_invoice_count_total?: number
          sync_error_message?: string | null
          sync_status?: Database["public"]["Enums"]["provider_sync_status"]
          updated_at?: string
          usage_status?: Database["public"]["Enums"]["provider_usage_status"]
        }
        Relationships: [
          {
            foreignKeyName: "contract_provider_status_contract_id_fkey"
            columns: ["contract_id"]
            isOneToOne: false
            referencedRelation: "contracts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "contract_provider_status_contract_id_fkey"
            columns: ["contract_id"]
            isOneToOne: false
            referencedRelation: "contracts_public_booking"
            referencedColumns: ["id"]
          },
        ]
      }
      contracts: {
        Row: {
          adresse: string | null
          approved_at: string | null
          approved_by: string | null
          auto_renewal: boolean
          bank_name: string | null
          base_fee_waived: boolean
          base_fee_waived_until: string | null
          bic: string | null
          bsnr: string | null
          bsnr_count: number
          cancellation_date: string | null
          cancellation_period_months: number
          confirmation_email_sent_at: string | null
          contract_number: string | null
          created_at: string
          created_by: string | null
          creditreform_approval_note: string | null
          creditreform_checked_at: string | null
          creditreform_checked_by: string | null
          creditreform_rating: string | null
          creditreform_score: number | null
          customer_confirmation_token: string | null
          customer_confirmed_at: string | null
          customer_id: string | null
          customer_name: string
          discount_percent: number
          document_name: string | null
          document_url: string | null
          duration_months: number
          effective_end_date: string | null
          email: string | null
          end_date: string
          fachrichtung: string | null
          generated_password: string | null
          hfx_customer_number: string | null
          iban: string | null
          iban_masked: string | null
          id: string
          kontoinhaber: string | null
          kontoinhaber_plz_ort: string | null
          kontoinhaber_strasse: string | null
          lanr: string | null
          lanr_count: number
          license_count: number
          mandate_accepted_at: string | null
          mandate_email_sent_at: string | null
          modules: string[] | null
          monthly_price: number
          mp_nr: string | null
          nachname: string | null
          notes: string | null
          one_time_fee: number
          ort: string | null
          overage_price_cap: number | null
          package_effective_from: string | null
          package_included_units: number | null
          package_overage_unit_price: number | null
          package_price_net: number | null
          package_tier: string | null
          paper_contract_pdf_path: string | null
          parent_contract_id: string | null
          payment_interval: string
          plz: string | null
          praxis: string | null
          praxisanschrift: string | null
          praxissystem: string | null
          product_name: string
          qodia_conflict: boolean
          qodia_synced: boolean
          qodia_unit_price: number
          rechnungs_email: string | null
          rechtsform: string | null
          sales_partner_id: string | null
          sales_partner_name: string | null
          selected_addon_modules: string[] | null
          signature_data: string | null
          start_date: string
          status: string
          stripe_customer_id: string | null
          stripe_subscription_id: string | null
          stundenaufwand_pro_woche: string | null
          telefon: string | null
          tippgeber_id: string | null
          updated_at: string
          vermittler_id: string | null
          vertrieb_signature_data: string | null
          vorname: string | null
          weitere_bsnr: string | null
          weitere_lanr: string | null
        }
        ComputedFields: never
        Insert: {
          adresse?: string | null
          approved_at?: string | null
          approved_by?: string | null
          auto_renewal?: boolean
          bank_name?: string | null
          base_fee_waived?: boolean
          base_fee_waived_until?: string | null
          bic?: string | null
          bsnr?: string | null
          bsnr_count?: number
          cancellation_date?: string | null
          cancellation_period_months?: number
          confirmation_email_sent_at?: string | null
          contract_number?: string | null
          created_at?: string
          created_by?: string | null
          creditreform_approval_note?: string | null
          creditreform_checked_at?: string | null
          creditreform_checked_by?: string | null
          creditreform_rating?: string | null
          creditreform_score?: number | null
          customer_confirmation_token?: string | null
          customer_confirmed_at?: string | null
          customer_id?: string | null
          customer_name: string
          discount_percent?: number
          document_name?: string | null
          document_url?: string | null
          duration_months?: number
          effective_end_date?: string | null
          email?: string | null
          end_date: string
          fachrichtung?: string | null
          generated_password?: string | null
          hfx_customer_number?: string | null
          iban?: string | null
          iban_masked?: string | null
          id?: string
          kontoinhaber?: string | null
          kontoinhaber_plz_ort?: string | null
          kontoinhaber_strasse?: string | null
          lanr?: string | null
          lanr_count?: number
          license_count?: number
          mandate_accepted_at?: string | null
          mandate_email_sent_at?: string | null
          modules?: string[] | null
          monthly_price?: number
          mp_nr?: string | null
          nachname?: string | null
          notes?: string | null
          one_time_fee?: number
          ort?: string | null
          overage_price_cap?: number | null
          package_effective_from?: string | null
          package_included_units?: number | null
          package_overage_unit_price?: number | null
          package_price_net?: number | null
          package_tier?: string | null
          paper_contract_pdf_path?: string | null
          parent_contract_id?: string | null
          payment_interval?: string
          plz?: string | null
          praxis?: string | null
          praxisanschrift?: string | null
          praxissystem?: string | null
          product_name: string
          qodia_conflict?: boolean
          qodia_synced?: boolean
          qodia_unit_price?: number
          rechnungs_email?: string | null
          rechtsform?: string | null
          sales_partner_id?: string | null
          sales_partner_name?: string | null
          selected_addon_modules?: string[] | null
          signature_data?: string | null
          start_date: string
          status?: string
          stripe_customer_id?: string | null
          stripe_subscription_id?: string | null
          stundenaufwand_pro_woche?: string | null
          telefon?: string | null
          tippgeber_id?: string | null
          updated_at?: string
          vermittler_id?: string | null
          vertrieb_signature_data?: string | null
          vorname?: string | null
          weitere_bsnr?: string | null
          weitere_lanr?: string | null
        }
        Update: {
          adresse?: string | null
          approved_at?: string | null
          approved_by?: string | null
          auto_renewal?: boolean
          bank_name?: string | null
          base_fee_waived?: boolean
          base_fee_waived_until?: string | null
          bic?: string | null
          bsnr?: string | null
          bsnr_count?: number
          cancellation_date?: string | null
          cancellation_period_months?: number
          confirmation_email_sent_at?: string | null
          contract_number?: string | null
          created_at?: string
          created_by?: string | null
          creditreform_approval_note?: string | null
          creditreform_checked_at?: string | null
          creditreform_checked_by?: string | null
          creditreform_rating?: string | null
          creditreform_score?: number | null
          customer_confirmation_token?: string | null
          customer_confirmed_at?: string | null
          customer_id?: string | null
          customer_name?: string
          discount_percent?: number
          document_name?: string | null
          document_url?: string | null
          duration_months?: number
          effective_end_date?: string | null
          email?: string | null
          end_date?: string
          fachrichtung?: string | null
          generated_password?: string | null
          hfx_customer_number?: string | null
          iban?: string | null
          iban_masked?: string | null
          id?: string
          kontoinhaber?: string | null
          kontoinhaber_plz_ort?: string | null
          kontoinhaber_strasse?: string | null
          lanr?: string | null
          lanr_count?: number
          license_count?: number
          mandate_accepted_at?: string | null
          mandate_email_sent_at?: string | null
          modules?: string[] | null
          monthly_price?: number
          mp_nr?: string | null
          nachname?: string | null
          notes?: string | null
          one_time_fee?: number
          ort?: string | null
          overage_price_cap?: number | null
          package_effective_from?: string | null
          package_included_units?: number | null
          package_overage_unit_price?: number | null
          package_price_net?: number | null
          package_tier?: string | null
          paper_contract_pdf_path?: string | null
          parent_contract_id?: string | null
          payment_interval?: string
          plz?: string | null
          praxis?: string | null
          praxisanschrift?: string | null
          praxissystem?: string | null
          product_name?: string
          qodia_conflict?: boolean
          qodia_synced?: boolean
          qodia_unit_price?: number
          rechnungs_email?: string | null
          rechtsform?: string | null
          sales_partner_id?: string | null
          sales_partner_name?: string | null
          selected_addon_modules?: string[] | null
          signature_data?: string | null
          start_date?: string
          status?: string
          stripe_customer_id?: string | null
          stripe_subscription_id?: string | null
          stundenaufwand_pro_woche?: string | null
          telefon?: string | null
          tippgeber_id?: string | null
          updated_at?: string
          vermittler_id?: string | null
          vertrieb_signature_data?: string | null
          vorname?: string | null
          weitere_bsnr?: string | null
          weitere_lanr?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "contracts_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "contracts_parent_contract_id_fkey"
            columns: ["parent_contract_id"]
            isOneToOne: false
            referencedRelation: "contracts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "contracts_parent_contract_id_fkey"
            columns: ["parent_contract_id"]
            isOneToOne: false
            referencedRelation: "contracts_public_booking"
            referencedColumns: ["id"]
          },
        ]
      }
      customer_events: {
        Row: {
          contract_id: string | null
          created_at: string
          created_by: string | null
          entity_id: string
          entity_type: string
          event_data: NonNullable<Json>
          event_type: string
          hfx_customer_number: string | null
          id: string
          lead_id: string | null
        }
        ComputedFields: never
        Insert: {
          contract_id?: string | null
          created_at?: string
          created_by?: string | null
          entity_id: string
          entity_type: string
          event_data?: NonNullable<Json>
          event_type: string
          hfx_customer_number?: string | null
          id?: string
          lead_id?: string | null
        }
        Update: {
          contract_id?: string | null
          created_at?: string
          created_by?: string | null
          entity_id?: string
          entity_type?: string
          event_data?: NonNullable<Json>
          event_type?: string
          hfx_customer_number?: string | null
          id?: string
          lead_id?: string | null
        }
        Relationships: []
      }
      customer_revenues: {
        Row: {
          created_at: string
          customer_name: string
          customer_number: string | null
          due_date: string | null
          exported_to_lexware: boolean
          gross_amount: number
          id: string
          invoice_date: string
          invoice_number: string
          lexware_export_date: string | null
          lexware_voucher_id: string | null
          net_amount: number
          notes: string | null
          paid_at: string | null
          payment_status: string
          praxis_id: string | null
          product_category: string | null
          product_name: string
          quantity: number
          tax_amount: number
          tax_rate: number
          unit_price: number
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          customer_name: string
          customer_number?: string | null
          due_date?: string | null
          exported_to_lexware?: boolean
          gross_amount: number
          id?: string
          invoice_date: string
          invoice_number: string
          lexware_export_date?: string | null
          lexware_voucher_id?: string | null
          net_amount: number
          notes?: string | null
          paid_at?: string | null
          payment_status?: string
          praxis_id?: string | null
          product_category?: string | null
          product_name: string
          quantity?: number
          tax_amount: number
          tax_rate?: number
          unit_price: number
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          customer_name?: string
          customer_number?: string | null
          due_date?: string | null
          exported_to_lexware?: boolean
          gross_amount?: number
          id?: string
          invoice_date?: string
          invoice_number?: string
          lexware_export_date?: string | null
          lexware_voucher_id?: string | null
          net_amount?: number
          notes?: string | null
          paid_at?: string | null
          payment_status?: string
          praxis_id?: string | null
          product_category?: string | null
          product_name?: string
          quantity?: number
          tax_amount?: number
          tax_rate?: number
          unit_price?: number
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "customer_revenues_praxis_id_fkey"
            columns: ["praxis_id"]
            isOneToOne: false
            referencedRelation: "praxis_reservations"
            referencedColumns: ["id"]
          },
        ]
      }
      customers: {
        Row: {
          abrechnungszentrum: string
          adresse: string | null
          base_fee_contract_id: string | null
          bsnr: string | null
          created_at: string
          email: string | null
          hfx_customer_number: string
          id: string
          lanr: string | null
          mp_nr: string | null
          nachname: string | null
          notes: string | null
          ort: string | null
          plz: string | null
          praxis_name: string | null
          salesforce_id: string | null
          stripe_customer_id: string | null
          telefon: string | null
          updated_at: string
          vorname: string | null
        }
        ComputedFields: never
        Insert: {
          abrechnungszentrum?: string
          adresse?: string | null
          base_fee_contract_id?: string | null
          bsnr?: string | null
          created_at?: string
          email?: string | null
          hfx_customer_number: string
          id?: string
          lanr?: string | null
          mp_nr?: string | null
          nachname?: string | null
          notes?: string | null
          ort?: string | null
          plz?: string | null
          praxis_name?: string | null
          salesforce_id?: string | null
          stripe_customer_id?: string | null
          telefon?: string | null
          updated_at?: string
          vorname?: string | null
        }
        Update: {
          abrechnungszentrum?: string
          adresse?: string | null
          base_fee_contract_id?: string | null
          bsnr?: string | null
          created_at?: string
          email?: string | null
          hfx_customer_number?: string
          id?: string
          lanr?: string | null
          mp_nr?: string | null
          nachname?: string | null
          notes?: string | null
          ort?: string | null
          plz?: string | null
          praxis_name?: string | null
          salesforce_id?: string | null
          stripe_customer_id?: string | null
          telefon?: string | null
          updated_at?: string
          vorname?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "customers_base_fee_contract_id_fkey"
            columns: ["base_fee_contract_id"]
            isOneToOne: false
            referencedRelation: "contracts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "customers_base_fee_contract_id_fkey"
            columns: ["base_fee_contract_id"]
            isOneToOne: false
            referencedRelation: "contracts_public_booking"
            referencedColumns: ["id"]
          },
        ]
      }
      demo_downloads: {
        Row: {
          company_name: string
          contact_name: string | null
          created_at: string
          created_by: string | null
          download_date: string
          email: string | null
          hfx_customer_number: string | null
          id: string
          notes: string | null
          product_name: string | null
          reminder_sent_at: string | null
          status: string
          telefon: string | null
          test_phase_end: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          company_name: string
          contact_name?: string | null
          created_at?: string
          created_by?: string | null
          download_date?: string
          email?: string | null
          hfx_customer_number?: string | null
          id?: string
          notes?: string | null
          product_name?: string | null
          reminder_sent_at?: string | null
          status?: string
          telefon?: string | null
          test_phase_end?: string | null
          updated_at?: string
        }
        Update: {
          company_name?: string
          contact_name?: string | null
          created_at?: string
          created_by?: string | null
          download_date?: string
          email?: string | null
          hfx_customer_number?: string | null
          id?: string
          notes?: string | null
          product_name?: string | null
          reminder_sent_at?: string | null
          status?: string
          telefon?: string | null
          test_phase_end?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      email_notification_settings: {
        Row: {
          category: string
          created_at: string
          description: string | null
          id: string
          is_enabled: boolean
          label: string
          setting_key: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          category?: string
          created_at?: string
          description?: string | null
          id?: string
          is_enabled?: boolean
          label: string
          setting_key: string
          updated_at?: string
        }
        Update: {
          category?: string
          created_at?: string
          description?: string | null
          id?: string
          is_enabled?: boolean
          label?: string
          setting_key?: string
          updated_at?: string
        }
        Relationships: []
      }
      email_template_overrides: {
        Row: {
          created_at: string
          html_content: string
          id: string
          template_key: string
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          html_content: string
          id?: string
          template_key: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          created_at?: string
          html_content?: string
          id?: string
          template_key?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: []
      }
      fibu_audit_log: {
        Row: {
          action_type: string
          changed_at: string
          changed_by: string | null
          entity_id: string
          entity_type: string
          id: string
          new_value_json: Json | null
          old_value_json: Json | null
          reason: string | null
        }
        ComputedFields: never
        Insert: {
          action_type: string
          changed_at?: string
          changed_by?: string | null
          entity_id: string
          entity_type: string
          id?: string
          new_value_json?: Json | null
          old_value_json?: Json | null
          reason?: string | null
        }
        Update: {
          action_type?: string
          changed_at?: string
          changed_by?: string | null
          entity_id?: string
          entity_type?: string
          id?: string
          new_value_json?: Json | null
          old_value_json?: Json | null
          reason?: string | null
        }
        Relationships: []
      }
      fibu_events: {
        Row: {
          amount_gross: number
          amount_net: number
          beneficiary_id: string | null
          beneficiary_type: string | null
          commission_amount: number | null
          commission_base_amount: number | null
          commission_rate: number | null
          commission_rule_version: string | null
          commission_type: string | null
          contract_id: string | null
          correction_of_event_id: string | null
          cost_type: string | null
          created_at: string
          created_by: string | null
          currency: string
          customer_id: string | null
          description: string | null
          event_type: string
          export_batch_id: string | null
          export_status: string
          exported_at: string | null
          id: string
          metadata: Json | null
          occurred_at: string
          period_end: string | null
          period_start: string | null
          product_name: string | null
          source_module: string
          source_reference_id: string | null
          status: string
          supplier: string | null
          tax_amount: number
        }
        ComputedFields: never
        Insert: {
          amount_gross?: number
          amount_net?: number
          beneficiary_id?: string | null
          beneficiary_type?: string | null
          commission_amount?: number | null
          commission_base_amount?: number | null
          commission_rate?: number | null
          commission_rule_version?: string | null
          commission_type?: string | null
          contract_id?: string | null
          correction_of_event_id?: string | null
          cost_type?: string | null
          created_at?: string
          created_by?: string | null
          currency?: string
          customer_id?: string | null
          description?: string | null
          event_type: string
          export_batch_id?: string | null
          export_status?: string
          exported_at?: string | null
          id?: string
          metadata?: Json | null
          occurred_at?: string
          period_end?: string | null
          period_start?: string | null
          product_name?: string | null
          source_module: string
          source_reference_id?: string | null
          status?: string
          supplier?: string | null
          tax_amount?: number
        }
        Update: {
          amount_gross?: number
          amount_net?: number
          beneficiary_id?: string | null
          beneficiary_type?: string | null
          commission_amount?: number | null
          commission_base_amount?: number | null
          commission_rate?: number | null
          commission_rule_version?: string | null
          commission_type?: string | null
          contract_id?: string | null
          correction_of_event_id?: string | null
          cost_type?: string | null
          created_at?: string
          created_by?: string | null
          currency?: string
          customer_id?: string | null
          description?: string | null
          event_type?: string
          export_batch_id?: string | null
          export_status?: string
          exported_at?: string | null
          id?: string
          metadata?: Json | null
          occurred_at?: string
          period_end?: string | null
          period_start?: string | null
          product_name?: string | null
          source_module?: string
          source_reference_id?: string | null
          status?: string
          supplier?: string | null
          tax_amount?: number
        }
        Relationships: [
          {
            foreignKeyName: "fibu_events_contract_id_fkey"
            columns: ["contract_id"]
            isOneToOne: false
            referencedRelation: "contracts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "fibu_events_contract_id_fkey"
            columns: ["contract_id"]
            isOneToOne: false
            referencedRelation: "contracts_public_booking"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "fibu_events_correction_of_event_id_fkey"
            columns: ["correction_of_event_id"]
            isOneToOne: false
            referencedRelation: "fibu_events"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "fibu_events_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "fibu_events_export_batch_id_fkey"
            columns: ["export_batch_id"]
            isOneToOne: false
            referencedRelation: "fibu_export_batches"
            referencedColumns: ["id"]
          },
        ]
      }
      fibu_export_batches: {
        Row: {
          amount_gross_total: number | null
          amount_net_total: number | null
          batch_reference: string
          created_at: string
          export_type: string
          exported_at: string
          exported_by: string | null
          filter_criteria: Json | null
          id: string
          notes: string | null
          period_from: string
          period_to: string
          record_count: number
          status: string
        }
        ComputedFields: never
        Insert: {
          amount_gross_total?: number | null
          amount_net_total?: number | null
          batch_reference: string
          created_at?: string
          export_type: string
          exported_at?: string
          exported_by?: string | null
          filter_criteria?: Json | null
          id?: string
          notes?: string | null
          period_from: string
          period_to: string
          record_count?: number
          status?: string
        }
        Update: {
          amount_gross_total?: number | null
          amount_net_total?: number | null
          batch_reference?: string
          created_at?: string
          export_type?: string
          exported_at?: string
          exported_by?: string | null
          filter_criteria?: Json | null
          id?: string
          notes?: string | null
          period_from?: string
          period_to?: string
          record_count?: number
          status?: string
        }
        Relationships: []
      }
      free_quota_grants: {
        Row: {
          created_at: string
          created_by: string | null
          grant_type: string
          hfx_customer_number: string
          id: string
          menge: number
          quelle: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string | null
          grant_type: string
          hfx_customer_number: string
          id?: string
          menge: number
          quelle?: string | null
        }
        Update: {
          created_at?: string
          created_by?: string | null
          grant_type?: string
          hfx_customer_number?: string
          id?: string
          menge?: number
          quelle?: string | null
        }
        Relationships: []
      }
      goae_commission_config: {
        Row: {
          ad_signup_bonus: number
          ad_signup_sprint_amount: number
          ad_signup_sprint_end: string
          ad_signup_sprint_threshold: number
          ad_usage_months: number
          ad_usage_percent: number
          created_at: string
          created_by: string | null
          id: string
          is_current: boolean
          note: string | null
          partner_usage_percent: number
          tippgeber_bonus: number
          tippgeber_revenue_threshold: number
          updated_at: string
          version: number
        }
        ComputedFields: never
        Insert: {
          ad_signup_bonus: number
          ad_signup_sprint_amount: number
          ad_signup_sprint_end: string
          ad_signup_sprint_threshold: number
          ad_usage_months: number
          ad_usage_percent: number
          created_at?: string
          created_by?: string | null
          id?: string
          is_current?: boolean
          note?: string | null
          partner_usage_percent: number
          tippgeber_bonus: number
          tippgeber_revenue_threshold: number
          updated_at?: string
          version: number
        }
        Update: {
          ad_signup_bonus?: number
          ad_signup_sprint_amount?: number
          ad_signup_sprint_end?: string
          ad_signup_sprint_threshold?: number
          ad_usage_months?: number
          ad_usage_percent?: number
          created_at?: string
          created_by?: string | null
          id?: string
          is_current?: boolean
          note?: string | null
          partner_usage_percent?: number
          tippgeber_bonus?: number
          tippgeber_revenue_threshold?: number
          updated_at?: string
          version?: number
        }
        Relationships: []
      }
      hubspot_sync_calls: {
        Row: {
          called_at: string
          conversion_id: string
          id: number
        }
        ComputedFields: never
        Insert: {
          called_at?: string
          conversion_id: string
          id?: number
        }
        Update: {
          called_at?: string
          conversion_id?: string
          id?: number
        }
        Relationships: []
      }
      hubspot_sync_log: {
        Row: {
          attempts: number
          conversion_id: string
          created_at: string
          email: string | null
          form_id: string
          hfx_customer_number: string | null
          last_attempt_at: string | null
          last_error: string | null
          last_http_status: number | null
          next_attempt_at: string | null
          page_url: string | null
          payload: NonNullable<Json>
          praxis_name: string | null
          sent_at: string | null
          status: string
          submitted_at: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          attempts?: number
          conversion_id: string
          created_at?: string
          email?: string | null
          form_id: string
          hfx_customer_number?: string | null
          last_attempt_at?: string | null
          last_error?: string | null
          last_http_status?: number | null
          next_attempt_at?: string | null
          page_url?: string | null
          payload: NonNullable<Json>
          praxis_name?: string | null
          sent_at?: string | null
          status: string
          submitted_at: string
          updated_at?: string
        }
        Update: {
          attempts?: number
          conversion_id?: string
          created_at?: string
          email?: string | null
          form_id?: string
          hfx_customer_number?: string | null
          last_attempt_at?: string | null
          last_error?: string | null
          last_http_status?: number | null
          next_attempt_at?: string | null
          page_url?: string | null
          payload?: NonNullable<Json>
          praxis_name?: string | null
          sent_at?: string | null
          status?: string
          submitted_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      hubspot_sync_settings: {
        Row: {
          id: number
          last_run_at: string | null
          last_run_error: string | null
          last_run_ok: boolean | null
          mode: string
          sync_start_at: string | null
        }
        ComputedFields: never
        Insert: {
          id?: number
          last_run_at?: string | null
          last_run_error?: string | null
          last_run_ok?: boolean | null
          mode?: string
          sync_start_at?: string | null
        }
        Update: {
          id?: number
          last_run_at?: string | null
          last_run_error?: string | null
          last_run_ok?: boolean | null
          mode?: string
          sync_start_at?: string | null
        }
        Relationships: []
      }
      integration_settings: {
        Row: {
          api_key_encrypted: string | null
          auto_sync_enabled: boolean
          created_at: string
          id: string
          integration_type: string
          is_connected: boolean
          last_sync_at: string | null
          sync_interval: string | null
          sync_time: string | null
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          api_key_encrypted?: string | null
          auto_sync_enabled?: boolean
          created_at?: string
          id?: string
          integration_type: string
          is_connected?: boolean
          last_sync_at?: string | null
          sync_interval?: string | null
          sync_time?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          api_key_encrypted?: string | null
          auto_sync_enabled?: boolean
          created_at?: string
          id?: string
          integration_type?: string
          is_connected?: boolean
          last_sync_at?: string | null
          sync_interval?: string | null
          sync_time?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      integration_sync_logs: {
        Row: {
          created_at: string
          error_details: string | null
          id: string
          integration_type: string
          message: string | null
          records_count: number | null
          status: string
          sync_type: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          error_details?: string | null
          id?: string
          integration_type: string
          message?: string | null
          records_count?: number | null
          status: string
          sync_type: string
          user_id: string
        }
        Update: {
          created_at?: string
          error_details?: string | null
          id?: string
          integration_type?: string
          message?: string | null
          records_count?: number | null
          status?: string
          sync_type?: string
          user_id?: string
        }
        Relationships: []
      }
      invoice_number_counter: {
        Row: {
          last_number: number
          updated_at: string
          year: number
        }
        ComputedFields: never
        Insert: {
          last_number?: number
          updated_at?: string
          year: number
        }
        Update: {
          last_number?: number
          updated_at?: string
          year?: number
        }
        Relationships: []
      }
      invoice_number_gaps: {
        Row: {
          id: string
          invoice_number: string
          period_description: string
          reason: string
          recorded_at: string
          recorded_by: string | null
          recorded_by_label: string
        }
        ComputedFields: never
        Insert: {
          id?: string
          invoice_number: string
          period_description: string
          reason: string
          recorded_at?: string
          recorded_by?: string | null
          recorded_by_label?: string
        }
        Update: {
          id?: string
          invoice_number?: string
          period_description?: string
          reason?: string
          recorded_at?: string
          recorded_by?: string | null
          recorded_by_label?: string
        }
        Relationships: []
      }
      invoice_status_log: {
        Row: {
          changed_at: string
          changed_by: string | null
          changed_by_label: string
          id: string
          invoice_id: string
          new_status: string
          note: string | null
          old_status: string | null
          seq: number
          source: string
        }
        ComputedFields: never
        Insert: {
          changed_at?: string
          changed_by?: string | null
          changed_by_label?: string
          id?: string
          invoice_id: string
          new_status: string
          note?: string | null
          old_status?: string | null
          seq?: never
          source?: string
        }
        Update: {
          changed_at?: string
          changed_by?: string | null
          changed_by_label?: string
          id?: string
          invoice_id?: string
          new_status?: string
          note?: string | null
          old_status?: string | null
          seq?: never
          source?: string
        }
        Relationships: [
          {
            foreignKeyName: "invoice_status_log_invoice_id_fkey"
            columns: ["invoice_id"]
            isOneToOne: false
            referencedRelation: "invoices"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invoice_status_log_invoice_id_fkey"
            columns: ["invoice_id"]
            isOneToOne: false
            referencedRelation: "v_combined_fibu_reconciliation"
            referencedColumns: ["record_id"]
          },
          {
            foreignKeyName: "invoice_status_log_invoice_id_fkey"
            columns: ["invoice_id"]
            isOneToOne: false
            referencedRelation: "v_invoice_fibu_reconciliation"
            referencedColumns: ["invoice_id"]
          },
        ]
      }
      invoices: {
        Row: {
          adresse: string | null
          billing_period_month: string | null
          cancels_invoice_id: string | null
          contract_id: string | null
          created_at: string
          created_by: string | null
          customer_name: string
          customer_number: string | null
          document_type: string
          due_date: string | null
          email_sent_at: string | null
          email_sent_by: string | null
          exported_to_lexware: boolean
          gross_amount: number
          id: string
          invoice_date: string
          invoice_number: string
          lexware_export_date: string | null
          lexware_voucher_id: string | null
          net_amount: number
          notes: string | null
          ort: string | null
          plz: string | null
          positions: NonNullable<Json>
          rechnungs_email: string | null
          refund_reference: string | null
          refund_waived_at: string | null
          refund_waived_reason: string | null
          refunded_at: string | null
          retry_attempted_at: string | null
          revenue_id: string | null
          status: string
          storno_reason: string | null
          stripe_invoice_id: string | null
          tax_amount: number
          tax_rate: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          adresse?: string | null
          billing_period_month?: string | null
          cancels_invoice_id?: string | null
          contract_id?: string | null
          created_at?: string
          created_by?: string | null
          customer_name: string
          customer_number?: string | null
          document_type?: string
          due_date?: string | null
          email_sent_at?: string | null
          email_sent_by?: string | null
          exported_to_lexware?: boolean
          gross_amount?: number
          id?: string
          invoice_date?: string
          invoice_number: string
          lexware_export_date?: string | null
          lexware_voucher_id?: string | null
          net_amount?: number
          notes?: string | null
          ort?: string | null
          plz?: string | null
          positions?: NonNullable<Json>
          rechnungs_email?: string | null
          refund_reference?: string | null
          refund_waived_at?: string | null
          refund_waived_reason?: string | null
          refunded_at?: string | null
          retry_attempted_at?: string | null
          revenue_id?: string | null
          status?: string
          storno_reason?: string | null
          stripe_invoice_id?: string | null
          tax_amount?: number
          tax_rate?: number
          updated_at?: string
        }
        Update: {
          adresse?: string | null
          billing_period_month?: string | null
          cancels_invoice_id?: string | null
          contract_id?: string | null
          created_at?: string
          created_by?: string | null
          customer_name?: string
          customer_number?: string | null
          document_type?: string
          due_date?: string | null
          email_sent_at?: string | null
          email_sent_by?: string | null
          exported_to_lexware?: boolean
          gross_amount?: number
          id?: string
          invoice_date?: string
          invoice_number?: string
          lexware_export_date?: string | null
          lexware_voucher_id?: string | null
          net_amount?: number
          notes?: string | null
          ort?: string | null
          plz?: string | null
          positions?: NonNullable<Json>
          rechnungs_email?: string | null
          refund_reference?: string | null
          refund_waived_at?: string | null
          refund_waived_reason?: string | null
          refunded_at?: string | null
          retry_attempted_at?: string | null
          revenue_id?: string | null
          status?: string
          storno_reason?: string | null
          stripe_invoice_id?: string | null
          tax_amount?: number
          tax_rate?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "invoices_cancels_invoice_id_fkey"
            columns: ["cancels_invoice_id"]
            isOneToOne: false
            referencedRelation: "invoices"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invoices_cancels_invoice_id_fkey"
            columns: ["cancels_invoice_id"]
            isOneToOne: false
            referencedRelation: "v_combined_fibu_reconciliation"
            referencedColumns: ["record_id"]
          },
          {
            foreignKeyName: "invoices_cancels_invoice_id_fkey"
            columns: ["cancels_invoice_id"]
            isOneToOne: false
            referencedRelation: "v_invoice_fibu_reconciliation"
            referencedColumns: ["invoice_id"]
          },
          {
            foreignKeyName: "invoices_contract_id_fkey"
            columns: ["contract_id"]
            isOneToOne: false
            referencedRelation: "contracts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invoices_contract_id_fkey"
            columns: ["contract_id"]
            isOneToOne: false
            referencedRelation: "contracts_public_booking"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invoices_revenue_id_fkey"
            columns: ["revenue_id"]
            isOneToOne: false
            referencedRelation: "customer_revenues"
            referencedColumns: ["id"]
          },
        ]
      }
      lead_credentials: {
        Row: {
          created_at: string
          generated_password: string | null
          lead_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          generated_password?: string | null
          lead_id: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          generated_password?: string | null
          lead_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "lead_credentials_lead_id_fkey"
            columns: ["lead_id"]
            isOneToOne: true
            referencedRelation: "leads"
            referencedColumns: ["id"]
          },
        ]
      }
      leads: {
        Row: {
          abrechnungszentrum: string
          adresse: string | null
          assigned_to: string | null
          assignment_source: string | null
          campaign_mail_sent_at: string | null
          campaign_token: string | null
          campaign_token_created_at: string | null
          campaign_token_used_at: string | null
          confirmation_email_sent: boolean
          created_at: string
          credentials_sent_at: string | null
          email: string
          hfx_customer_number: string | null
          honorarplus_synced: boolean
          id: string
          interested_products: string[] | null
          mobilnummer: string
          mp_nummer: string | null
          nachname: string
          nachricht: string | null
          ort: string | null
          plz: string
          praxis_name: string
          qodia_conflict: boolean
          qodia_invoice_count_month: number | null
          qodia_invoice_count_total: number | null
          qodia_last_usage_at: string | null
          qodia_signup_error: string | null
          qodia_synced: boolean
          qodia_usage_error: string | null
          qodia_usage_synced_at: string | null
          registration_attempts: number
          salesforce_id: string | null
          salesforce_synced: boolean
          source: string
          status: string
          tippgeber_id: string | null
          updated_at: string
          vermittler_id: string | null
          vorname: string
        }
        ComputedFields: never
        Insert: {
          abrechnungszentrum?: string
          adresse?: string | null
          assigned_to?: string | null
          assignment_source?: string | null
          campaign_mail_sent_at?: string | null
          campaign_token?: string | null
          campaign_token_created_at?: string | null
          campaign_token_used_at?: string | null
          confirmation_email_sent?: boolean
          created_at?: string
          credentials_sent_at?: string | null
          email: string
          hfx_customer_number?: string | null
          honorarplus_synced?: boolean
          id?: string
          interested_products?: string[] | null
          mobilnummer: string
          mp_nummer?: string | null
          nachname: string
          nachricht?: string | null
          ort?: string | null
          plz: string
          praxis_name: string
          qodia_conflict?: boolean
          qodia_invoice_count_month?: number | null
          qodia_invoice_count_total?: number | null
          qodia_last_usage_at?: string | null
          qodia_signup_error?: string | null
          qodia_synced?: boolean
          qodia_usage_error?: string | null
          qodia_usage_synced_at?: string | null
          registration_attempts?: number
          salesforce_id?: string | null
          salesforce_synced?: boolean
          source?: string
          status?: string
          tippgeber_id?: string | null
          updated_at?: string
          vermittler_id?: string | null
          vorname: string
        }
        Update: {
          abrechnungszentrum?: string
          adresse?: string | null
          assigned_to?: string | null
          assignment_source?: string | null
          campaign_mail_sent_at?: string | null
          campaign_token?: string | null
          campaign_token_created_at?: string | null
          campaign_token_used_at?: string | null
          confirmation_email_sent?: boolean
          created_at?: string
          credentials_sent_at?: string | null
          email?: string
          hfx_customer_number?: string | null
          honorarplus_synced?: boolean
          id?: string
          interested_products?: string[] | null
          mobilnummer?: string
          mp_nummer?: string | null
          nachname?: string
          nachricht?: string | null
          ort?: string | null
          plz?: string
          praxis_name?: string
          qodia_conflict?: boolean
          qodia_invoice_count_month?: number | null
          qodia_invoice_count_total?: number | null
          qodia_last_usage_at?: string | null
          qodia_signup_error?: string | null
          qodia_synced?: boolean
          qodia_usage_error?: string | null
          qodia_usage_synced_at?: string | null
          registration_attempts?: number
          salesforce_id?: string | null
          salesforce_synced?: boolean
          source?: string
          status?: string
          tippgeber_id?: string | null
          updated_at?: string
          vermittler_id?: string | null
          vorname?: string
        }
        Relationships: []
      }
      partner_commission_overrides: {
        Row: {
          commission_type: string
          commission_value: number
          created_at: string
          id: string
          product_name: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          commission_type?: string
          commission_value?: number
          created_at?: string
          id?: string
          product_name: string
          updated_at?: string
          user_id: string
        }
        Update: {
          commission_type?: string
          commission_value?: number
          created_at?: string
          id?: string
          product_name?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      plz_assignment_log: {
        Row: {
          assignment_source: string
          changed_by: string | null
          created_at: string | null
          entity_id: string
          entity_type: string
          id: string
          matched_rule: string | null
          plz: string | null
          resolved_gebietsleiter_id: string | null
          resolved_gebietsleiter_name: string | null
        }
        ComputedFields: never
        Insert: {
          assignment_source: string
          changed_by?: string | null
          created_at?: string | null
          entity_id: string
          entity_type: string
          id?: string
          matched_rule?: string | null
          plz?: string | null
          resolved_gebietsleiter_id?: string | null
          resolved_gebietsleiter_name?: string | null
        }
        Update: {
          assignment_source?: string
          changed_by?: string | null
          created_at?: string | null
          entity_id?: string
          entity_type?: string
          id?: string
          matched_rule?: string | null
          plz?: string | null
          resolved_gebietsleiter_id?: string | null
          resolved_gebietsleiter_name?: string | null
        }
        Relationships: []
      }
      plz_gebietsleiter_mapping: {
        Row: {
          created_at: string
          gebietsleiter_id: string | null
          gebietsleiter_name: string
          id: string
          is_active: boolean
          notes: string | null
          plz_bis: string | null
          plz_prefix: string
          plz_von: string | null
          priority: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          gebietsleiter_id?: string | null
          gebietsleiter_name: string
          id?: string
          is_active?: boolean
          notes?: string | null
          plz_bis?: string | null
          plz_prefix: string
          plz_von?: string | null
          priority?: number
          updated_at?: string
        }
        Update: {
          created_at?: string
          gebietsleiter_id?: string | null
          gebietsleiter_name?: string
          id?: string
          is_active?: boolean
          notes?: string | null
          plz_bis?: string | null
          plz_prefix?: string
          plz_von?: string | null
          priority?: number
          updated_at?: string
        }
        Relationships: []
      }
      praxen: {
        Row: {
          adresse: string | null
          buchungs_datum: string | null
          converted_from_lead_id: string | null
          created_at: string
          email: string | null
          id: string
          module: string[] | null
          mp_nr: string | null
          name: string
          ort: string | null
          plz: string | null
          preis: number | null
          produkt: string | null
          status: string | null
          telefon: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          adresse?: string | null
          buchungs_datum?: string | null
          converted_from_lead_id?: string | null
          created_at?: string
          email?: string | null
          id?: string
          module?: string[] | null
          mp_nr?: string | null
          name: string
          ort?: string | null
          plz?: string | null
          preis?: number | null
          produkt?: string | null
          status?: string | null
          telefon?: string | null
          updated_at?: string
        }
        Update: {
          adresse?: string | null
          buchungs_datum?: string | null
          converted_from_lead_id?: string | null
          created_at?: string
          email?: string | null
          id?: string
          module?: string[] | null
          mp_nr?: string | null
          name?: string
          ort?: string | null
          plz?: string | null
          preis?: number | null
          produkt?: string | null
          status?: string | null
          telefon?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "praxen_converted_from_lead_id_fkey"
            columns: ["converted_from_lead_id"]
            isOneToOne: false
            referencedRelation: "leads"
            referencedColumns: ["id"]
          },
        ]
      }
      praxis_reservations: {
        Row: {
          arzt_namen: string
          assigned_ad_id: string | null
          assigned_ad_name: string | null
          assignment_source: string | null
          contract_id: string | null
          converted_at: string | null
          converted_by_user_id: string | null
          created_at: string
          customer_id: string | null
          hausnummer: string
          id: string
          interested_products: string[]
          lead_id: string | null
          notes: string | null
          ort: string
          plz: string
          praxis_name: string
          reservation_months: number
          reserved_by: string | null
          reserved_by_name: string | null
          reserved_until: string
          status: string | null
          strasse: string
          telefon: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          arzt_namen: string
          assigned_ad_id?: string | null
          assigned_ad_name?: string | null
          assignment_source?: string | null
          contract_id?: string | null
          converted_at?: string | null
          converted_by_user_id?: string | null
          created_at?: string
          customer_id?: string | null
          hausnummer: string
          id?: string
          interested_products?: string[]
          lead_id?: string | null
          notes?: string | null
          ort: string
          plz: string
          praxis_name: string
          reservation_months?: number
          reserved_by?: string | null
          reserved_by_name?: string | null
          reserved_until: string
          status?: string | null
          strasse: string
          telefon: string
          updated_at?: string
        }
        Update: {
          arzt_namen?: string
          assigned_ad_id?: string | null
          assigned_ad_name?: string | null
          assignment_source?: string | null
          contract_id?: string | null
          converted_at?: string | null
          converted_by_user_id?: string | null
          created_at?: string
          customer_id?: string | null
          hausnummer?: string
          id?: string
          interested_products?: string[]
          lead_id?: string | null
          notes?: string | null
          ort?: string
          plz?: string
          praxis_name?: string
          reservation_months?: number
          reserved_by?: string | null
          reserved_by_name?: string | null
          reserved_until?: string
          status?: string | null
          strasse?: string
          telefon?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "praxis_reservations_contract_id_fkey"
            columns: ["contract_id"]
            isOneToOne: false
            referencedRelation: "contracts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "praxis_reservations_contract_id_fkey"
            columns: ["contract_id"]
            isOneToOne: false
            referencedRelation: "contracts_public_booking"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "praxis_reservations_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "praxis_reservations_lead_id_fkey"
            columns: ["lead_id"]
            isOneToOne: false
            referencedRelation: "leads"
            referencedColumns: ["id"]
          },
        ]
      }
      processed_stripe_events: {
        Row: {
          error_message: string | null
          event_type: string
          id: string
          metadata: Json | null
          processed_at: string
          status: string
          stripe_event_id: string
        }
        ComputedFields: never
        Insert: {
          error_message?: string | null
          event_type: string
          id?: string
          metadata?: Json | null
          processed_at?: string
          status?: string
          stripe_event_id: string
        }
        Update: {
          error_message?: string | null
          event_type?: string
          id?: string
          metadata?: Json | null
          processed_at?: string
          status?: string
          stripe_event_id?: string
        }
        Relationships: []
      }
      product_commissions: {
        Row: {
          commission_type: string
          commission_value: number
          created_at: string
          description: string | null
          id: string
          is_active: boolean
          product_name: string
          sprint_bonus_1: number | null
          sprint_bonus_2: number | null
          sprint_end: string | null
          sprint_start: string | null
          sprint_target_1: number | null
          sprint_target_2: number | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          commission_type?: string
          commission_value?: number
          created_at?: string
          description?: string | null
          id?: string
          is_active?: boolean
          product_name: string
          sprint_bonus_1?: number | null
          sprint_bonus_2?: number | null
          sprint_end?: string | null
          sprint_start?: string | null
          sprint_target_1?: number | null
          sprint_target_2?: number | null
          updated_at?: string
        }
        Update: {
          commission_type?: string
          commission_value?: number
          created_at?: string
          description?: string | null
          id?: string
          is_active?: boolean
          product_name?: string
          sprint_bonus_1?: number | null
          sprint_bonus_2?: number | null
          sprint_end?: string | null
          sprint_start?: string | null
          sprint_target_1?: number | null
          sprint_target_2?: number | null
          updated_at?: string
        }
        Relationships: []
      }
      product_modules: {
        Row: {
          created_at: string
          description: string | null
          id: string
          is_active: boolean
          monthly_price: number
          name: string
          product_id: string
          sort_order: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          description?: string | null
          id?: string
          is_active?: boolean
          monthly_price?: number
          name: string
          product_id: string
          sort_order?: number
          updated_at?: string
        }
        Update: {
          created_at?: string
          description?: string | null
          id?: string
          is_active?: boolean
          monthly_price?: number
          name?: string
          product_id?: string
          sort_order?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "product_modules_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      products: {
        Row: {
          agb_pdf_path: string | null
          base_license_includes: string | null
          base_license_price: number | null
          cancellation_period_months: number
          created_at: string
          description: string | null
          extra_unit_label: string | null
          extra_unit_price: number | null
          id: string
          is_active: boolean
          licensing_notes: string | null
          monthly_price: number
          name: string
          one_time_fee: number
          price_per_unit: number | null
          price_per_unit_12m: number | null
          price_per_unit_3m: number | null
          price_per_unit_6m: number | null
          price_per_unit_label: string | null
          promo_base_fee_end_date: string | null
          promo_end_date: string | null
          promo_price: number | null
          promo_price_label: string | null
          provider_flags: NonNullable<Json>
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          agb_pdf_path?: string | null
          base_license_includes?: string | null
          base_license_price?: number | null
          cancellation_period_months?: number
          created_at?: string
          description?: string | null
          extra_unit_label?: string | null
          extra_unit_price?: number | null
          id?: string
          is_active?: boolean
          licensing_notes?: string | null
          monthly_price?: number
          name: string
          one_time_fee?: number
          price_per_unit?: number | null
          price_per_unit_12m?: number | null
          price_per_unit_3m?: number | null
          price_per_unit_6m?: number | null
          price_per_unit_label?: string | null
          promo_base_fee_end_date?: string | null
          promo_end_date?: string | null
          promo_price?: number | null
          promo_price_label?: string | null
          provider_flags?: NonNullable<Json>
          updated_at?: string
        }
        Update: {
          agb_pdf_path?: string | null
          base_license_includes?: string | null
          base_license_price?: number | null
          cancellation_period_months?: number
          created_at?: string
          description?: string | null
          extra_unit_label?: string | null
          extra_unit_price?: number | null
          id?: string
          is_active?: boolean
          licensing_notes?: string | null
          monthly_price?: number
          name?: string
          one_time_fee?: number
          price_per_unit?: number | null
          price_per_unit_12m?: number | null
          price_per_unit_3m?: number | null
          price_per_unit_6m?: number | null
          price_per_unit_label?: string | null
          promo_base_fee_end_date?: string | null
          promo_end_date?: string | null
          promo_price?: number | null
          promo_price_label?: string | null
          provider_flags?: NonNullable<Json>
          updated_at?: string
        }
        Relationships: []
      }
      profiles: {
        Row: {
          created_at: string
          email: string | null
          full_name: string
          id: string
          last_seen_at: string | null
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          email?: string | null
          full_name: string
          id?: string
          last_seen_at?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          email?: string | null
          full_name?: string
          id?: string
          last_seen_at?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      registration_requests: {
        Row: {
          attempt_count: number
          company: string | null
          created_at: string
          email: string
          full_name: string
          id: string
          last_attempt_at: string | null
          message: string | null
          notification_claimed_at: string | null
          reviewed_at: string | null
          reviewed_by: string | null
          status: string
        }
        ComputedFields: never
        Insert: {
          attempt_count?: number
          company?: string | null
          created_at?: string
          email: string
          full_name: string
          id?: string
          last_attempt_at?: string | null
          message?: string | null
          notification_claimed_at?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          status?: string
        }
        Update: {
          attempt_count?: number
          company?: string | null
          created_at?: string
          email?: string
          full_name?: string
          id?: string
          last_attempt_at?: string | null
          message?: string | null
          notification_claimed_at?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          status?: string
        }
        Relationships: []
      }
      salesforce_connections: {
        Row: {
          access_token: string | null
          code_verifier: string | null
          created_at: string
          id: string
          instance_url: string | null
          is_connected: boolean | null
          issued_at: string | null
          refresh_token: string | null
          token_type: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          access_token?: string | null
          code_verifier?: string | null
          created_at?: string
          id?: string
          instance_url?: string | null
          is_connected?: boolean | null
          issued_at?: string | null
          refresh_token?: string | null
          token_type?: string | null
          updated_at?: string
        }
        Update: {
          access_token?: string | null
          code_verifier?: string | null
          created_at?: string
          id?: string
          instance_url?: string | null
          is_connected?: boolean | null
          issued_at?: string | null
          refresh_token?: string | null
          token_type?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      signature_audit_logs: {
        Row: {
          contract_id: string
          created_at: string
          created_by: string | null
          document_hash: string | null
          id: string
          ip_address: string | null
          signature_data_hash: string | null
          signed_at: string
          signer_email: string | null
          signer_name: string
          signer_type: string
          user_agent: string | null
        }
        ComputedFields: never
        Insert: {
          contract_id: string
          created_at?: string
          created_by?: string | null
          document_hash?: string | null
          id?: string
          ip_address?: string | null
          signature_data_hash?: string | null
          signed_at?: string
          signer_email?: string | null
          signer_name: string
          signer_type: string
          user_agent?: string | null
        }
        Update: {
          contract_id?: string
          created_at?: string
          created_by?: string | null
          document_hash?: string | null
          id?: string
          ip_address?: string | null
          signature_data_hash?: string | null
          signed_at?: string
          signer_email?: string | null
          signer_name?: string
          signer_type?: string
          user_agent?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "signature_audit_logs_contract_id_fkey"
            columns: ["contract_id"]
            isOneToOne: false
            referencedRelation: "contracts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "signature_audit_logs_contract_id_fkey"
            columns: ["contract_id"]
            isOneToOne: false
            referencedRelation: "contracts_public_booking"
            referencedColumns: ["id"]
          },
        ]
      }
      tipp_leads: {
        Row: {
          ad_email: string | null
          ad_telefon: string | null
          arzt_name: string
          assignment_source: string | null
          created_at: string
          created_by: string
          email: string | null
          geschaeftsbereich: string
          gewuenschte_dienstleistung: string
          id: string
          notes: string | null
          plz: string
          praxis_name: string
          reservation_until: string | null
          salesforce_id: string | null
          salesforce_synced: boolean
          status: string
          telefon: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          ad_email?: string | null
          ad_telefon?: string | null
          arzt_name: string
          assignment_source?: string | null
          created_at?: string
          created_by: string
          email?: string | null
          geschaeftsbereich: string
          gewuenschte_dienstleistung: string
          id?: string
          notes?: string | null
          plz: string
          praxis_name: string
          reservation_until?: string | null
          salesforce_id?: string | null
          salesforce_synced?: boolean
          status?: string
          telefon?: string | null
          updated_at?: string
        }
        Update: {
          ad_email?: string | null
          ad_telefon?: string | null
          arzt_name?: string
          assignment_source?: string | null
          created_at?: string
          created_by?: string
          email?: string | null
          geschaeftsbereich?: string
          gewuenschte_dienstleistung?: string
          id?: string
          notes?: string | null
          plz?: string
          praxis_name?: string
          reservation_until?: string | null
          salesforce_id?: string | null
          salesforce_synced?: boolean
          status?: string
          telefon?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      tippgeber_agreements: {
        Row: {
          file_name: string
          file_path: string
          id: string
          uploaded_at: string
          uploaded_by: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          file_name: string
          file_path: string
          id?: string
          uploaded_at?: string
          uploaded_by?: string | null
          user_id: string
        }
        Update: {
          file_name?: string
          file_path?: string
          id?: string
          uploaded_at?: string
          uploaded_by?: string | null
          user_id?: string
        }
        Relationships: []
      }
      tippgeber_milestone_tracking: {
        Row: {
          contract_id: string | null
          created_at: string
          cumulative_revenue: number
          id: string
          milestone_reached: boolean
          milestone_reached_at: string | null
          payout_id: string | null
          payout_triggered: boolean
          payout_triggered_at: string | null
          payout_triggered_by: string | null
          tippgeber_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          contract_id?: string | null
          created_at?: string
          cumulative_revenue?: number
          id?: string
          milestone_reached?: boolean
          milestone_reached_at?: string | null
          payout_id?: string | null
          payout_triggered?: boolean
          payout_triggered_at?: string | null
          payout_triggered_by?: string | null
          tippgeber_id: string
          updated_at?: string
        }
        Update: {
          contract_id?: string | null
          created_at?: string
          cumulative_revenue?: number
          id?: string
          milestone_reached?: boolean
          milestone_reached_at?: string | null
          payout_id?: string | null
          payout_triggered?: boolean
          payout_triggered_at?: string | null
          payout_triggered_by?: string | null
          tippgeber_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "tippgeber_milestone_tracking_contract_id_fkey"
            columns: ["contract_id"]
            isOneToOne: false
            referencedRelation: "contracts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tippgeber_milestone_tracking_contract_id_fkey"
            columns: ["contract_id"]
            isOneToOne: false
            referencedRelation: "contracts_public_booking"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tippgeber_milestone_tracking_payout_id_fkey"
            columns: ["payout_id"]
            isOneToOne: false
            referencedRelation: "commission_payouts"
            referencedColumns: ["id"]
          },
        ]
      }
      tippgeber_partner_assignments: {
        Row: {
          created_at: string
          id: string
          is_active: boolean
          notes: string | null
          partner_user_id: string
          tippgeber_user_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          is_active?: boolean
          notes?: string | null
          partner_user_id: string
          tippgeber_user_id: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          id?: string
          is_active?: boolean
          notes?: string | null
          partner_user_id?: string
          tippgeber_user_id?: string
          updated_at?: string
        }
        Relationships: []
      }
      umsatz_report_dispatches: {
        Row: {
          created_at: string
          error: string | null
          id: string
          mode: string
          period_key: string
          recipients: string[]
          sent_at: string | null
          status: string
          triggered_by: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          error?: string | null
          id?: string
          mode: string
          period_key: string
          recipients: string[]
          sent_at?: string | null
          status: string
          triggered_by?: string | null
        }
        Update: {
          created_at?: string
          error?: string | null
          id?: string
          mode?: string
          period_key?: string
          recipients?: string[]
          sent_at?: string | null
          status?: string
          triggered_by?: string | null
        }
        Relationships: []
      }
      usage_charges: {
        Row: {
          contract_id: string | null
          hfx_customer_number: string
          id: string
          invoice_id: string | null
          net_amount: number
          notes: string | null
          period_from: string
          period_to: string
          quantity: number
          received_at: string
          source: string
          status: string
          unit_description: string
          unit_price: number
        }
        ComputedFields: never
        Insert: {
          contract_id?: string | null
          hfx_customer_number: string
          id?: string
          invoice_id?: string | null
          net_amount?: number
          notes?: string | null
          period_from: string
          period_to: string
          quantity?: number
          received_at?: string
          source?: string
          status?: string
          unit_description?: string
          unit_price?: number
        }
        Update: {
          contract_id?: string | null
          hfx_customer_number?: string
          id?: string
          invoice_id?: string | null
          net_amount?: number
          notes?: string | null
          period_from?: string
          period_to?: string
          quantity?: number
          received_at?: string
          source?: string
          status?: string
          unit_description?: string
          unit_price?: number
        }
        Relationships: [
          {
            foreignKeyName: "usage_charges_contract_id_fkey"
            columns: ["contract_id"]
            isOneToOne: false
            referencedRelation: "contracts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "usage_charges_contract_id_fkey"
            columns: ["contract_id"]
            isOneToOne: false
            referencedRelation: "contracts_public_booking"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "usage_charges_invoice_id_fkey"
            columns: ["invoice_id"]
            isOneToOne: false
            referencedRelation: "invoices"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "usage_charges_invoice_id_fkey"
            columns: ["invoice_id"]
            isOneToOne: false
            referencedRelation: "v_combined_fibu_reconciliation"
            referencedColumns: ["record_id"]
          },
          {
            foreignKeyName: "usage_charges_invoice_id_fkey"
            columns: ["invoice_id"]
            isOneToOne: false
            referencedRelation: "v_invoice_fibu_reconciliation"
            referencedColumns: ["invoice_id"]
          },
        ]
      }
      user_regional_assignments: {
        Row: {
          created_at: string
          id: string
          regional_lead_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          regional_lead_id: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          regional_lead_id?: string
          user_id?: string
        }
        Relationships: []
      }
      user_roles: {
        Row: {
          created_at: string
          id: string
          is_active: boolean
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          is_active?: boolean
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          is_active?: boolean
          role?: Database["public"]["Enums"]["app_role"]
          user_id?: string
        }
        Relationships: []
      }
    }
    Views: {
      contracts_public_booking: {
        Row: {
          customer_name: string | null
          fachrichtung: string | null
          hfx_customer_number: string | null
          id: string | null
          modules: string[] | null
          monthly_price: number | null
          praxis: string | null
          product_name: string | null
          rechtsform: string | null
          status: string | null
        }
        ComputedFields: never
        Insert: {
          customer_name?: string | null
          fachrichtung?: string | null
          hfx_customer_number?: string | null
          id?: string | null
          modules?: string[] | null
          monthly_price?: number | null
          praxis?: string | null
          product_name?: string | null
          rechtsform?: string | null
          status?: string | null
        }
        Update: {
          customer_name?: string | null
          fachrichtung?: string | null
          hfx_customer_number?: string | null
          id?: string | null
          modules?: string[] | null
          monthly_price?: number | null
          praxis?: string | null
          product_name?: string | null
          rechtsform?: string | null
          status?: string | null
        }
        Relationships: []
      }
      fibu_export_batch_seq_view: {
        Row: {
          nextval: number | null
        }
        ComputedFields: never
        Relationships: []
      }
      v_combined_fibu_reconciliation: {
        Row: {
          contract_id: string | null
          customer_name: string | null
          customer_number: string | null
          data_source: string | null
          delta_gross: number | null
          delta_net: number | null
          fibu_event_count: number | null
          fibu_event_types: string[] | null
          fibu_gross_total: number | null
          fibu_net_total: number | null
          fibu_tax_total: number | null
          is_legacy: boolean | null
          reconciliation_status: string | null
          record_date: string | null
          record_id: string | null
          record_number: string | null
          source_created_at: string | null
          source_gross: number | null
          source_net: number | null
          source_status: string | null
          source_tax: number | null
        }
        ComputedFields: never
        Relationships: [
          {
            foreignKeyName: "invoices_contract_id_fkey"
            columns: ["contract_id"]
            isOneToOne: false
            referencedRelation: "contracts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invoices_contract_id_fkey"
            columns: ["contract_id"]
            isOneToOne: false
            referencedRelation: "contracts_public_booking"
            referencedColumns: ["id"]
          },
        ]
      }
      v_customer_revenues_compat: {
        Row: {
          created_at: string | null
          customer_name: string | null
          customer_number: string | null
          data_source: string | null
          due_date: string | null
          exported_to_lexware: boolean | null
          gross_amount: number | null
          id: string | null
          invoice_date: string | null
          invoice_number: string | null
          is_legacy: boolean | null
          lexware_export_date: string | null
          lexware_voucher_id: string | null
          net_amount: number | null
          notes: string | null
          paid_at: string | null
          payment_status: string | null
          praxis_id: string | null
          product_category: string | null
          product_name: string | null
          quantity: number | null
          tax_amount: number | null
          tax_rate: number | null
          unit_price: number | null
          updated_at: string | null
          user_id: string | null
        }
        ComputedFields: never
        Relationships: []
      }
      v_invoice_fibu_reconciliation: {
        Row: {
          contract_id: string | null
          customer_name: string | null
          customer_number: string | null
          delta_gross: number | null
          delta_net: number | null
          fibu_event_count: number | null
          fibu_event_types: string[] | null
          fibu_gross_total: number | null
          fibu_net_total: number | null
          fibu_tax_total: number | null
          invoice_created_at: string | null
          invoice_date: string | null
          invoice_gross: number | null
          invoice_id: string | null
          invoice_net: number | null
          invoice_number: string | null
          invoice_status: string | null
          invoice_tax: number | null
          reconciliation_status: string | null
        }
        ComputedFields: never
        Relationships: [
          {
            foreignKeyName: "invoices_contract_id_fkey"
            columns: ["contract_id"]
            isOneToOne: false
            referencedRelation: "contracts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invoices_contract_id_fkey"
            columns: ["contract_id"]
            isOneToOne: false
            referencedRelation: "contracts_public_booking"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Functions: {
      _plz_reassignment_candidates: {
        Args: Record<PropertyKey, never>
        Returns: {
          alter_ad_id: string
          alter_ad_name: string
          hfx_customer_number: string
          lead_id: string
          matched_rule: string
          neuer_ad_id: string
          neuer_ad_name: string
          plz: string
          praxis_name: string
        }[]
      }
      _umsatz_rechnungen_core: {
        Args: {
          p_actor_uid: string
          p_all_access: boolean
          p_customer: string
          p_from: string
          p_own: boolean
          p_product: string
          p_regional: boolean
          p_sales_partner_id: string
          p_to: string
        }
        Returns: {
          ad_name: string
          bezahlt_am: string
          brutto: number
          datum: string
          erstattet_am: string
          grundgebuehr_netto: number
          invoice_id: string
          kunde: string
          kundennr: string
          netto: number
          nutzung_netto: number
          produkt: string
          provision_angelegt: number
          rechnungsnr: string
          sales_partner_id: string
          status: string
          typ: string
        }[]
      }
      _umsatz_uebersicht_core: {
        Args: {
          p_actor_uid: string
          p_all_access: boolean
          p_customer: string
          p_from: string
          p_own: boolean
          p_product: string
          p_regional: boolean
          p_sales_partner_ids: string[]
          p_to: string
        }
        Returns: {
          ad_name: string
          anz_rechnungen: number
          davon_grundgebuehr_netto: number
          davon_nutzung_netto: number
          davon_sonstige_netto: number
          erstattet_brutto: number
          monat: string
          offen_brutto: number
          prov_angelegt: number
          prov_ausgezahlt: number
          prov_ausstehend: number
          prov_freigegeben: number
          provisionsquote: number
          regional_lead_id: string
          regional_lead_name: string
          rolle: string
          sales_partner_id: string
          storno_netto: number
          umsatz_brutto: number
          umsatz_netto: number
          vereinnahmt_brutto: number
          vertraege_aktiv: number
          vertraege_gekuendigt: number
          vertraege_neu: number
        }[]
      }
      admin_create_free_quota_grant: {
        Args: {
          p_grant_type: string
          p_hfx_customer_number: string
          p_menge: number
          p_quelle: string
        }
        Returns: {
          created_at: string
          created_by: string | null
          grant_type: string
          hfx_customer_number: string
          id: string
          menge: number
          quelle: string | null
        }
        SetofOptions: {
          from: "*"
          to: "free_quota_grants"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      admin_get_free_quota_overview: {
        Args: { p_hfx_customer_number: string }
        Returns: Json
      }
      apply_login_email_change: {
        Args: { p_hfx: string; p_new: string; p_old: string }
        Returns: undefined
      }
      apply_plz_reassignment: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      backfill_storno_documents: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      can_write_customer_event: {
        Args: { p_contract_id: string; p_lead_id: string }
        Returns: boolean
      }
      cancel_invoice: {
        Args: { p_invoice_id: string; p_reason: string }
        Returns: Json
      }
      contract_uses_provider: {
        Args: { _contract_id: string; _provider: string }
        Returns: boolean
      }
      convert_reservation_to_lead:
        | {
            Args: {
              p_email: string
              p_force?: boolean
              p_mobilnummer: string
              p_nachname: string
              p_reservation_id: string
              p_vorname: string
            }
            Returns: {
              hfx_customer_number: string
              lead_id: string
            }[]
          }
        | {
            Args: {
              p_email: string
              p_force?: boolean
              p_interested_products?: string[]
              p_mobilnummer: string
              p_nachname: string
              p_reservation_id: string
              p_vorname: string
            }
            Returns: {
              hfx_customer_number: string
              lead_id: string
            }[]
          }
      correct_refund_date: {
        Args: { p_invoice_id: string; p_new_date: string; p_reason: string }
        Returns: Json
      }
      create_agb_version: {
        Args: {
          p_file_name: string
          p_product_id: string
          p_storage_path: string
        }
        Returns: number
      }
      create_goae_commission_config: {
        Args: {
          p_ad_signup_bonus: number
          p_ad_signup_sprint_amount: number
          p_ad_signup_sprint_end: string
          p_ad_signup_sprint_threshold: number
          p_ad_usage_months: number
          p_ad_usage_percent: number
          p_note?: string
          p_partner_usage_percent: number
          p_tippgeber_bonus: number
          p_tippgeber_revenue_threshold: number
        }
        Returns: {
          ad_signup_bonus: number
          ad_signup_sprint_amount: number
          ad_signup_sprint_end: string
          ad_signup_sprint_threshold: number
          ad_usage_months: number
          ad_usage_percent: number
          created_at: string
          created_by: string | null
          id: string
          is_current: boolean
          note: string | null
          partner_usage_percent: number
          tippgeber_bonus: number
          tippgeber_revenue_threshold: number
          updated_at: string
          version: number
        }
        SetofOptions: {
          from: "*"
          to: "goae_commission_config"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      create_manual_invoice: {
        Args: {
          p_adresse?: string
          p_contract_id?: string
          p_customer_name: string
          p_customer_number?: string
          p_due_date?: string
          p_gross_amount?: number
          p_net_amount: number
          p_notes?: string
          p_ort?: string
          p_period_end?: string
          p_period_start?: string
          p_plz?: string
          p_positions: Json
          p_rechnungs_email?: string
          p_tax_amount?: number
          p_tax_rate?: number
          p_usage_charge_id?: string
        }
        Returns: Json
      }
      get_cron_secret: { Args: Record<PropertyKey, never>; Returns: string }
      get_fibu_completeness_check: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      get_fk_unique_columns: {
        Args: { p_column: string; p_table: string }
        Returns: boolean
      }
      get_invoices_readonly: {
        Args: Record<PropertyKey, never>
        Returns: {
          adresse: string
          billing_period_month: string
          customer_name: string
          customer_number: string
          due_date: string
          email_sent_at: string
          gross_amount: number
          id: string
          invoice_date: string
          invoice_number: string
          net_amount: number
          ort: string
          plz: string
          positions: Json
          status: string
          tax_amount: number
          tax_rate: number
        }[]
      }
      get_my_referred_leads: {
        Args: Record<PropertyKey, never>
        Returns: {
          erfasst_am: string
          lead_status: string
          ort: string
          praxis_name: string
          provisionshinweis: string
          vertrag_entstanden: boolean
        }[]
      }
      get_public_contract_booking: {
        Args: { p_contract_id: string }
        Returns: {
          base_fee_waived: boolean
          base_fee_waived_until: string
          cancellation_period_months: number
          customer_name: string
          duration_months: number
          fachrichtung: string
          hfx_customer_number: string
          id: string
          modules: string[]
          monthly_price: number
          praxis: string
          product_name: string
          qodia_unit_price: number
          rechtsform: string
          status: string
        }[]
      }
      get_public_contract_package_context: {
        Args: { p_contract_id: string }
        Returns: {
          contract_created_at: string
          contract_id: string
          lead_created_at: string
          lead_credentials_sent_at: string
          package_tier: string
          qodia_invoice_count_total: number
        }[]
      }
      get_salesforce_connection_status: {
        Args: Record<PropertyKey, never>
        Returns: {
          instance_url: string
          is_connected: boolean
          last_sync_at: string
        }[]
      }
      get_umsatz_rechnungen: {
        Args: {
          p_customer?: string
          p_from: string
          p_product?: string
          p_sales_partner_id?: string
          p_to: string
        }
        Returns: {
          ad_name: string
          bezahlt_am: string
          brutto: number
          datum: string
          erstattet_am: string
          grundgebuehr_netto: number
          invoice_id: string
          kunde: string
          kundennr: string
          netto: number
          nutzung_netto: number
          produkt: string
          provision_angelegt: number
          rechnungsnr: string
          sales_partner_id: string
          status: string
          typ: string
        }[]
      }
      get_umsatz_rechnungen_system: {
        Args: { p_from: string; p_to: string }
        Returns: {
          ad_name: string
          bezahlt_am: string
          brutto: number
          datum: string
          erstattet_am: string
          grundgebuehr_netto: number
          invoice_id: string
          kunde: string
          kundennr: string
          netto: number
          nutzung_netto: number
          produkt: string
          provision_angelegt: number
          rechnungsnr: string
          sales_partner_id: string
          status: string
          typ: string
        }[]
      }
      get_umsatz_uebersicht: {
        Args: {
          p_customer?: string
          p_from: string
          p_product?: string
          p_sales_partner_ids?: string[]
          p_to: string
        }
        Returns: {
          ad_name: string
          anz_rechnungen: number
          davon_grundgebuehr_netto: number
          davon_nutzung_netto: number
          davon_sonstige_netto: number
          erstattet_brutto: number
          monat: string
          offen_brutto: number
          prov_angelegt: number
          prov_ausgezahlt: number
          prov_ausstehend: number
          prov_freigegeben: number
          provisionsquote: number
          regional_lead_id: string
          regional_lead_name: string
          rolle: string
          sales_partner_id: string
          storno_netto: number
          umsatz_brutto: number
          umsatz_netto: number
          vereinnahmt_brutto: number
          vertraege_aktiv: number
          vertraege_gekuendigt: number
          vertraege_neu: number
        }[]
      }
      get_umsatz_uebersicht_system: {
        Args: { p_from: string; p_to: string }
        Returns: {
          ad_name: string
          anz_rechnungen: number
          davon_grundgebuehr_netto: number
          davon_nutzung_netto: number
          davon_sonstige_netto: number
          erstattet_brutto: number
          monat: string
          offen_brutto: number
          prov_angelegt: number
          prov_ausgezahlt: number
          prov_ausstehend: number
          prov_freigegeben: number
          provisionsquote: number
          regional_lead_id: string
          regional_lead_name: string
          rolle: string
          sales_partner_id: string
          storno_netto: number
          umsatz_brutto: number
          umsatz_netto: number
          vereinnahmt_brutto: number
          vertraege_aktiv: number
          vertraege_gekuendigt: number
          vertraege_neu: number
        }[]
      }
      has_role: {
        Args: {
          _role: Database["public"]["Enums"]["app_role"]
          _user_id: string
        }
        Returns: boolean
      }
      invoice_refund_open: { Args: { p_invoice_id: string }; Returns: boolean }
      is_current_agb_path: { Args: { p_path: string }; Returns: boolean }
      is_in_regional_lead_team: {
        Args: { _regional_lead_id: string; _user_id: string }
        Returns: boolean
      }
      is_test_customer: {
        Args: { p_customer_number: string }
        Returns: boolean
      }
      is_tippgeber_of: {
        Args: { _partner_user_id: string; _tippgeber_user_id: string }
        Returns: boolean
      }
      preview_plz_reassignment: {
        Args: Record<PropertyKey, never>
        Returns: {
          alter_ad_id: string
          alter_ad_name: string
          hfx_customer_number: string
          lead_id: string
          matched_rule: string
          neuer_ad_id: string
          neuer_ad_name: string
          plz: string
          praxis_name: string
        }[]
      }
      reassign_contract_ad: {
        Args: { p_contract_id: string; p_new_ad: string; p_reason?: string }
        Returns: undefined
      }
      recompute_contract_provider_usage: {
        Args: { _contract_id: string; _provider?: string }
        Returns: undefined
      }
      resolve_plz_ad: {
        Args: { plz_input: string }
        Returns: {
          gebietsleiter_id: string
          gebietsleiter_name: string
          matched_rule: string
        }[]
      }
      set_current_agb_version: {
        Args: { p_product_id: string; p_version: number }
        Returns: undefined
      }
      set_lead_referrer: {
        Args: {
          p_lead_id: string
          p_tippgeber_id: string
          p_vermittler_id: string
        }
        Returns: undefined
      }
      submit_registration_request: {
        Args: {
          p_company?: string
          p_email: string
          p_full_name: string
          p_message?: string
        }
        Returns: Json
      }
      waive_invoice_refund: {
        Args: { p_invoice_id: string; p_reason: string }
        Returns: Json
      }
    }
    Enums: {
      app_role:
        | "admin"
        | "sales_partner"
        | "user"
        | "sales_lead"
        | "vertragsabteilung"
        | "regional_lead"
        | "tippgeber"
        | "fibu"
      provider_registration_status:
        | "not_registered"
        | "invited"
        | "registered"
        | "active"
      provider_sync_status: "not_started" | "transferred" | "error" | "unknown"
      provider_usage_status: "no_usage" | "first_usage" | "active" | "inactive"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      app_role: [
        "admin",
        "sales_partner",
        "user",
        "sales_lead",
        "vertragsabteilung",
        "regional_lead",
        "tippgeber",
        "fibu",
      ],
      provider_registration_status: [
        "not_registered",
        "invited",
        "registered",
        "active",
      ],
      provider_sync_status: ["not_started", "transferred", "error", "unknown"],
      provider_usage_status: ["no_usage", "first_usage", "active", "inactive"],
    },
  },
} as const
