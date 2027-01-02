export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  public: {
    Tables: {
      ai_model_catalog: {
        Row: {
          auto_analyze_reasoning_level: string | null
          auto_suggest_reasoning_level: string | null
          created_at: string
          display_name: string
          enabled: boolean
          id: string
          provider: string
          provider_model: string
          reasoning_levels: string[]
          reasoning_selectable: boolean
          selectable: boolean
          sort_order: number
          updated_at: string
        }
        Insert: {
          auto_analyze_reasoning_level?: string | null
          auto_suggest_reasoning_level?: string | null
          created_at?: string
          display_name: string
          enabled?: boolean
          id: string
          provider: string
          provider_model: string
          reasoning_levels?: string[]
          reasoning_selectable?: boolean
          selectable?: boolean
          sort_order?: number
          updated_at?: string
        }
        Update: {
          auto_analyze_reasoning_level?: string | null
          auto_suggest_reasoning_level?: string | null
          created_at?: string
          display_name?: string
          enabled?: boolean
          id?: string
          provider?: string
          provider_model?: string
          reasoning_levels?: string[]
          reasoning_selectable?: boolean
          selectable?: boolean
          sort_order?: number
          updated_at?: string
        }
        Relationships: []
      }
      ai_provider_usage_events: {
        Row: {
          cache_write_input_tokens: number | null
          cache_write_input_usd_per_mtok: number | null
          cached_input_tokens: number | null
          cached_input_usd_per_mtok: number | null
          cost_status: string
          has_unmodeled_usage: boolean
          id: string
          input_tokens: number | null
          input_usd_per_mtok: number | null
          list_price_estimate_usd: number | null
          model_selection_source: string
          occurred_at: string
          operation: string
          operation_outcome: string
          output_tokens: number | null
          output_usd_per_mtok: number | null
          price_record_id: string | null
          provider: string
          provider_attempts: number
          provider_http_status: number | null
          provider_model: string
          provider_outcome: string
          provider_total_tokens: number | null
          reasoning_output_tokens: number | null
          reasoning_source: string
          recorded_at: string
          resolved_reasoning_level: string | null
          telemetry_version: number
          usage_status: string
          user_id: string
        }
        Insert: {
          cache_write_input_tokens?: number | null
          cache_write_input_usd_per_mtok?: number | null
          cached_input_tokens?: number | null
          cached_input_usd_per_mtok?: number | null
          cost_status: string
          has_unmodeled_usage: boolean
          id?: string
          input_tokens?: number | null
          input_usd_per_mtok?: number | null
          list_price_estimate_usd?: number | null
          model_selection_source: string
          occurred_at: string
          operation: string
          operation_outcome: string
          output_tokens?: number | null
          output_usd_per_mtok?: number | null
          price_record_id?: string | null
          provider: string
          provider_attempts: number
          provider_http_status?: number | null
          provider_model: string
          provider_outcome: string
          provider_total_tokens?: number | null
          reasoning_output_tokens?: number | null
          reasoning_source: string
          recorded_at?: string
          resolved_reasoning_level?: string | null
          telemetry_version: number
          usage_status: string
          user_id: string
        }
        Update: {
          cache_write_input_tokens?: number | null
          cache_write_input_usd_per_mtok?: number | null
          cached_input_tokens?: number | null
          cached_input_usd_per_mtok?: number | null
          cost_status?: string
          has_unmodeled_usage?: boolean
          id?: string
          input_tokens?: number | null
          input_usd_per_mtok?: number | null
          list_price_estimate_usd?: number | null
          model_selection_source?: string
          occurred_at?: string
          operation?: string
          operation_outcome?: string
          output_tokens?: number | null
          output_usd_per_mtok?: number | null
          price_record_id?: string | null
          provider?: string
          provider_attempts?: number
          provider_http_status?: number | null
          provider_model?: string
          provider_outcome?: string
          provider_total_tokens?: number | null
          reasoning_output_tokens?: number | null
          reasoning_source?: string
          recorded_at?: string
          resolved_reasoning_level?: string | null
          telemetry_version?: number
          usage_status?: string
          user_id?: string
        }
        Relationships: []
      }
      assistant_pilot_members: {
        Row: {
          created_at: string
          user_id: string
        }
        Insert: {
          created_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          user_id?: string
        }
        Relationships: []
      }
      assistant_requests: {
        Row: {
          attempt_id: string
          claimed_at: string
          expires_at: string
          fingerprint: string
          lease_until: string
          request_id: string
          settled_at: string | null
          status: string
          unit_returned: boolean
          user_id: string
        }
        Insert: {
          attempt_id: string
          claimed_at: string
          expires_at: string
          fingerprint: string
          lease_until: string
          request_id: string
          settled_at?: string | null
          status?: string
          unit_returned?: boolean
          user_id: string
        }
        Update: {
          attempt_id?: string
          claimed_at?: string
          expires_at?: string
          fingerprint?: string
          lease_until?: string
          request_id?: string
          settled_at?: string | null
          status?: string
          unit_returned?: boolean
          user_id?: string
        }
        Relationships: []
      }
      attachment_cleanup_queue: {
        Row: {
          created_at: string
          file_path: string
          id: string
          reason: string
          user_id: string
        }
        Insert: {
          created_at?: string
          file_path: string
          id?: string
          reason: string
          user_id: string
        }
        Update: {
          created_at?: string
          file_path?: string
          id?: string
          reason?: string
          user_id?: string
        }
        Relationships: []
      }
      attachment_cleanup_tombstone: {
        Row: {
          created_at: string
          file_path: string
          user_id: string
        }
        Insert: {
          created_at?: string
          file_path: string
          user_id: string
        }
        Update: {
          created_at?: string
          file_path?: string
          user_id?: string
        }
        Relationships: []
      }
      author_identities: {
        Row: {
          created_at: string
          id: string
          preferred_name: string
          updated_at: string
          user_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          preferred_name: string
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          preferred_name?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      author_identity_aliases: {
        Row: {
          alias: string
          created_at: string
          id: string
          identity_id: string
          user_id: string
        }
        Insert: {
          alias: string
          created_at?: string
          id?: string
          identity_id: string
          user_id: string
        }
        Update: {
          alias?: string
          created_at?: string
          id?: string
          identity_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "author_identity_aliases_identity_fk"
            columns: ["user_id", "identity_id"]
            isOneToOne: false
            referencedRelation: "author_identities"
            referencedColumns: ["user_id", "id"]
          },
        ]
      }
      author_identity_links: {
        Row: {
          author_index: number
          author_name_snapshot: string
          created_at: string
          id: string
          identity_id: string
          paper_id: string
          resolution_basis: string
          user_id: string
        }
        Insert: {
          author_index: number
          author_name_snapshot: string
          created_at?: string
          id?: string
          identity_id: string
          paper_id: string
          resolution_basis: string
          user_id: string
        }
        Update: {
          author_index?: number
          author_name_snapshot?: string
          created_at?: string
          id?: string
          identity_id?: string
          paper_id?: string
          resolution_basis?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "author_identity_links_identity_fk"
            columns: ["user_id", "identity_id"]
            isOneToOne: false
            referencedRelation: "author_identities"
            referencedColumns: ["user_id", "id"]
          },
          {
            foreignKeyName: "author_identity_links_paper_fk"
            columns: ["user_id", "paper_id"]
            isOneToOne: false
            referencedRelation: "papers"
            referencedColumns: ["user_id", "id"]
          },
        ]
      }
      author_identity_merges: {
        Row: {
          created_at: string
          source_identity_id: string
          target_identity_id: string
          user_id: string
        }
        Insert: {
          created_at?: string
          source_identity_id: string
          target_identity_id: string
          user_id: string
        }
        Update: {
          created_at?: string
          source_identity_id?: string
          target_identity_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "author_identity_merges_source_fk"
            columns: ["user_id", "source_identity_id"]
            isOneToOne: false
            referencedRelation: "author_identities"
            referencedColumns: ["user_id", "id"]
          },
          {
            foreignKeyName: "author_identity_merges_target_fk"
            columns: ["user_id", "target_identity_id"]
            isOneToOne: false
            referencedRelation: "author_identities"
            referencedColumns: ["user_id", "id"]
          },
        ]
      }
      evidence_arms: {
        Row: {
          arm_role: string
          created_at: string
          display_label: string
          id: string
          position: number
          study_id: string
          updated_at: string
          user_id: string
        }
        Insert: {
          arm_role: string
          created_at?: string
          display_label: string
          id?: string
          position: number
          study_id: string
          updated_at?: string
          user_id: string
        }
        Update: {
          arm_role?: string
          created_at?: string
          display_label?: string
          id?: string
          position?: number
          study_id?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "evidence_arms_study_fkey"
            columns: ["user_id", "study_id"]
            isOneToOne: false
            referencedRelation: "evidence_studies"
            referencedColumns: ["user_id", "id"]
          },
        ]
      }
      evidence_events: {
        Row: {
          after: Json | null
          before: Json | null
          event_type: string
          field_key: string | null
          id: string
          note: string | null
          occurred_at: string
          op: string | null
          ordinal: number
          payload_sha256: string | null
          request_id: string
          result: Json | null
          study_id: string
          study_version: number
          target_id: string | null
          user_id: string
        }
        Insert: {
          after?: Json | null
          before?: Json | null
          event_type: string
          field_key?: string | null
          id?: string
          note?: string | null
          occurred_at?: string
          op?: string | null
          ordinal: number
          payload_sha256?: string | null
          request_id: string
          result?: Json | null
          study_id: string
          study_version: number
          target_id?: string | null
          user_id: string
        }
        Update: {
          after?: Json | null
          before?: Json | null
          event_type?: string
          field_key?: string | null
          id?: string
          note?: string | null
          occurred_at?: string
          op?: string | null
          ordinal?: number
          payload_sha256?: string | null
          request_id?: string
          result?: Json | null
          study_id?: string
          study_version?: number
          target_id?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "evidence_events_study_fkey"
            columns: ["user_id", "study_id"]
            isOneToOne: false
            referencedRelation: "evidence_studies"
            referencedColumns: ["user_id", "id"]
          },
        ]
      }
      evidence_field_anchors: {
        Row: {
          created_at: string
          id: string
          locator_kind: string | null
          locator_text: string | null
          match_count: number | null
          match_end: number | null
          match_occurrence: number | null
          match_start: number | null
          matched_at: string | null
          normalization_version: string | null
          paper_id: string
          position: number | null
          purpose: string
          quote_text: string | null
          snapshot_id: string | null
          source_kind: string
          study_id: string
          user_id: string
          value_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          locator_kind?: string | null
          locator_text?: string | null
          match_count?: number | null
          match_end?: number | null
          match_occurrence?: number | null
          match_start?: number | null
          matched_at?: string | null
          normalization_version?: string | null
          paper_id: string
          position?: number | null
          purpose: string
          quote_text?: string | null
          snapshot_id?: string | null
          source_kind: string
          study_id: string
          user_id: string
          value_id: string
        }
        Update: {
          created_at?: string
          id?: string
          locator_kind?: string | null
          locator_text?: string | null
          match_count?: number | null
          match_end?: number | null
          match_occurrence?: number | null
          match_start?: number | null
          matched_at?: string | null
          normalization_version?: string | null
          paper_id?: string
          position?: number | null
          purpose?: string
          quote_text?: string | null
          snapshot_id?: string | null
          source_kind?: string
          study_id?: string
          user_id?: string
          value_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "evidence_field_anchors_link_fkey"
            columns: ["user_id", "study_id", "paper_id"]
            isOneToOne: false
            referencedRelation: "evidence_study_reports"
            referencedColumns: ["user_id", "study_id", "paper_id"]
          },
          {
            foreignKeyName: "evidence_field_anchors_snapshot_fkey"
            columns: ["user_id", "study_id", "paper_id", "snapshot_id"]
            isOneToOne: false
            referencedRelation: "evidence_source_snapshots"
            referencedColumns: ["user_id", "study_id", "paper_id", "id"]
          },
          {
            foreignKeyName: "evidence_field_anchors_study_fkey"
            columns: ["user_id", "study_id"]
            isOneToOne: false
            referencedRelation: "evidence_studies"
            referencedColumns: ["user_id", "id"]
          },
          {
            foreignKeyName: "evidence_field_anchors_value_fkey"
            columns: ["user_id", "study_id", "value_id"]
            isOneToOne: false
            referencedRelation: "evidence_field_values"
            referencedColumns: ["user_id", "study_id", "id"]
          },
        ]
      }
      evidence_field_values: {
        Row: {
          arm_id: string | null
          created_at: string
          extraction_method: string
          field_key: string
          id: string
          note: string | null
          outcome_id: string | null
          review_note: string | null
          review_reason: string | null
          review_status: string
          reviewed_at: string | null
          reviewed_version: number | null
          state_reason: string | null
          study_id: string
          updated_at: string
          user_id: string
          value_code: string | null
          value_int: number | null
          value_list: string[] | null
          value_state: string
          value_text: string | null
          value_version: number
        }
        Insert: {
          arm_id?: string | null
          created_at?: string
          extraction_method?: string
          field_key: string
          id?: string
          note?: string | null
          outcome_id?: string | null
          review_note?: string | null
          review_reason?: string | null
          review_status?: string
          reviewed_at?: string | null
          reviewed_version?: number | null
          state_reason?: string | null
          study_id: string
          updated_at?: string
          user_id: string
          value_code?: string | null
          value_int?: number | null
          value_list?: string[] | null
          value_state: string
          value_text?: string | null
          value_version?: number
        }
        Update: {
          arm_id?: string | null
          created_at?: string
          extraction_method?: string
          field_key?: string
          id?: string
          note?: string | null
          outcome_id?: string | null
          review_note?: string | null
          review_reason?: string | null
          review_status?: string
          reviewed_at?: string | null
          reviewed_version?: number | null
          state_reason?: string | null
          study_id?: string
          updated_at?: string
          user_id?: string
          value_code?: string | null
          value_int?: number | null
          value_list?: string[] | null
          value_state?: string
          value_text?: string | null
          value_version?: number
        }
        Relationships: [
          {
            foreignKeyName: "evidence_field_values_arm_fkey"
            columns: ["user_id", "study_id", "arm_id"]
            isOneToOne: false
            referencedRelation: "evidence_arms"
            referencedColumns: ["user_id", "study_id", "id"]
          },
          {
            foreignKeyName: "evidence_field_values_outcome_fkey"
            columns: ["user_id", "study_id", "outcome_id"]
            isOneToOne: false
            referencedRelation: "evidence_outcomes"
            referencedColumns: ["user_id", "study_id", "id"]
          },
          {
            foreignKeyName: "evidence_field_values_study_fkey"
            columns: ["user_id", "study_id"]
            isOneToOne: false
            referencedRelation: "evidence_studies"
            referencedColumns: ["user_id", "id"]
          },
        ]
      }
      evidence_outcomes: {
        Row: {
          created_at: string
          display_label: string
          id: string
          position: number
          study_id: string
          updated_at: string
          user_id: string
        }
        Insert: {
          created_at?: string
          display_label: string
          id?: string
          position: number
          study_id: string
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          display_label?: string
          id?: string
          position?: number
          study_id?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "evidence_outcomes_study_fkey"
            columns: ["user_id", "study_id"]
            isOneToOne: false
            referencedRelation: "evidence_studies"
            referencedColumns: ["user_id", "id"]
          },
        ]
      }
      evidence_source_snapshots: {
        Row: {
          captured_at: string
          char_count: number
          exact_sha256: string
          exact_text: string
          id: string
          normalization_version: string
          normalized_sha256: string
          paper_id: string
          seq: number
          source_kind: string
          study_id: string
          user_id: string
        }
        Insert: {
          captured_at?: string
          char_count: number
          exact_sha256: string
          exact_text: string
          id?: string
          normalization_version: string
          normalized_sha256: string
          paper_id: string
          seq: number
          source_kind: string
          study_id: string
          user_id: string
        }
        Update: {
          captured_at?: string
          char_count?: number
          exact_sha256?: string
          exact_text?: string
          id?: string
          normalization_version?: string
          normalized_sha256?: string
          paper_id?: string
          seq?: number
          source_kind?: string
          study_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "evidence_source_snapshots_link_fkey"
            columns: ["user_id", "study_id", "paper_id"]
            isOneToOne: false
            referencedRelation: "evidence_study_reports"
            referencedColumns: ["user_id", "study_id", "paper_id"]
          },
          {
            foreignKeyName: "evidence_source_snapshots_study_fkey"
            columns: ["user_id", "study_id"]
            isOneToOne: false
            referencedRelation: "evidence_studies"
            referencedColumns: ["user_id", "id"]
          },
        ]
      }
      evidence_studies: {
        Row: {
          created_at: string
          design_profile: string
          id: string
          label: string
          notes: string | null
          row_version: number
          updated_at: string
          user_id: string
        }
        Insert: {
          created_at?: string
          design_profile: string
          id?: string
          label: string
          notes?: string | null
          row_version?: number
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          design_profile?: string
          id?: string
          label?: string
          notes?: string | null
          row_version?: number
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      evidence_study_reports: {
        Row: {
          created_at: string
          id: string
          link_basis: string
          link_status: string
          paper_id: string
          study_id: string
          updated_at: string
          user_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          link_basis: string
          link_status: string
          paper_id: string
          study_id: string
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          link_basis?: string
          link_status?: string
          paper_id?: string
          study_id?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "evidence_study_reports_paper_fkey"
            columns: ["user_id", "paper_id"]
            isOneToOne: false
            referencedRelation: "papers"
            referencedColumns: ["user_id", "id"]
          },
          {
            foreignKeyName: "evidence_study_reports_study_fkey"
            columns: ["user_id", "study_id"]
            isOneToOne: false
            referencedRelation: "evidence_studies"
            referencedColumns: ["user_id", "id"]
          },
        ]
      }
      filter_presets: {
        Row: {
          created_at: string
          id: string
          name: string
          payload: Json
          updated_at: string
          user_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          name: string
          payload: Json
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          name?: string
          payload?: Json
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      internal_user_access: {
        Row: {
          ai_quota_exempt: boolean
          created_at: string
          created_by: string | null
          role: string
          updated_at: string
          user_id: string
        }
        Insert: {
          ai_quota_exempt?: boolean
          created_at?: string
          created_by?: string | null
          role: string
          updated_at?: string
          user_id: string
        }
        Update: {
          ai_quota_exempt?: boolean
          created_at?: string
          created_by?: string | null
          role?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      keyword_exclusion_pool: {
        Row: {
          created_at: string
          id: string
          keyword: string
          user_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          keyword: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          keyword?: string
          user_id?: string
        }
        Relationships: []
      }
      keyword_pool: {
        Row: {
          created_at: string
          id: string
          keyword: string
          user_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          keyword: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          keyword?: string
          user_id?: string
        }
        Relationships: []
      }
      paper_attachments: {
        Row: {
          created_at: string
          file_name: string
          file_path: string
          file_type: string
          id: string
          paper_id: string
          size_bytes: number
          user_id: string
        }
        Insert: {
          created_at?: string
          file_name: string
          file_path: string
          file_type: string
          id?: string
          paper_id: string
          size_bytes: number
          user_id: string
        }
        Update: {
          created_at?: string
          file_name?: string
          file_path?: string
          file_type?: string
          id?: string
          paper_id?: string
          size_bytes?: number
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "paper_attachments_paper_id_fkey"
            columns: ["paper_id"]
            isOneToOne: false
            referencedRelation: "papers"
            referencedColumns: ["id"]
          },
        ]
      }
      paper_projects: {
        Row: {
          paper_id: string
          project_id: string
        }
        Insert: {
          paper_id: string
          project_id: string
        }
        Update: {
          paper_id?: string
          project_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "paper_projects_paper_id_fkey"
            columns: ["paper_id"]
            isOneToOne: false
            referencedRelation: "papers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "paper_projects_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      paper_tags: {
        Row: {
          paper_id: string
          tag_id: string
        }
        Insert: {
          paper_id: string
          tag_id: string
        }
        Update: {
          paper_id?: string
          tag_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "paper_tags_paper_id_fkey"
            columns: ["paper_id"]
            isOneToOne: false
            referencedRelation: "papers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "paper_tags_tag_id_fkey"
            columns: ["tag_id"]
            isOneToOne: false
            referencedRelation: "tags"
            referencedColumns: ["id"]
          },
        ]
      }
      papers: {
        Row: {
          abstract: string | null
          author_provenance: Json | null
          authors: Json | null
          created_at: string
          doi: string | null
          drive_url: string | null
          has_abstract: boolean | null
          id: string
          insert_order: number
          journal: string | null
          journal_url: string | null
          keywords: Json | null
          mesh_terms: Json | null
          notes: string | null
          pmid: string | null
          pubmed_url: string | null
          raw_keywords: Json | null
          raw_publication_types: Json | null
          raw_study_type: string | null
          search_vector: unknown
          statistical_methods: Json | null
          study_type: string | null
          substances: Json | null
          title: string
          tldr: string | null
          updated_at: string
          user_id: string
          year: number | null
        }
        Insert: {
          abstract?: string | null
          author_provenance?: Json | null
          authors?: Json | null
          created_at?: string
          doi?: string | null
          drive_url?: string | null
          has_abstract?: boolean | null
          id?: string
          insert_order?: number
          journal?: string | null
          journal_url?: string | null
          keywords?: Json | null
          mesh_terms?: Json | null
          notes?: string | null
          pmid?: string | null
          pubmed_url?: string | null
          raw_keywords?: Json | null
          raw_publication_types?: Json | null
          raw_study_type?: string | null
          search_vector?: unknown
          statistical_methods?: Json | null
          study_type?: string | null
          substances?: Json | null
          title: string
          tldr?: string | null
          updated_at?: string
          user_id: string
          year?: number | null
        }
        Update: {
          abstract?: string | null
          author_provenance?: Json | null
          authors?: Json | null
          created_at?: string
          doi?: string | null
          drive_url?: string | null
          has_abstract?: boolean | null
          id?: string
          insert_order?: number
          journal?: string | null
          journal_url?: string | null
          keywords?: Json | null
          mesh_terms?: Json | null
          notes?: string | null
          pmid?: string | null
          pubmed_url?: string | null
          raw_keywords?: Json | null
          raw_publication_types?: Json | null
          raw_study_type?: string | null
          search_vector?: unknown
          statistical_methods?: Json | null
          study_type?: string | null
          substances?: Json | null
          title?: string
          tldr?: string | null
          updated_at?: string
          user_id?: string
          year?: number | null
        }
        Relationships: []
      }
      profiles: {
        Row: {
          created_at: string
          display_name: string | null
          email: string | null
          id: string
          pubmed_api_key: string | null
          updated_at: string
          user_id: string
        }
        Insert: {
          created_at?: string
          display_name?: string | null
          email?: string | null
          id?: string
          pubmed_api_key?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          display_name?: string | null
          email?: string | null
          id?: string
          pubmed_api_key?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      projects: {
        Row: {
          color: string | null
          created_at: string
          description: string | null
          id: string
          name: string
          user_id: string
        }
        Insert: {
          color?: string | null
          created_at?: string
          description?: string | null
          id?: string
          name: string
          user_id: string
        }
        Update: {
          color?: string | null
          created_at?: string
          description?: string | null
          id?: string
          name?: string
          user_id?: string
        }
        Relationships: []
      }
      study_type_exclusion_pool: {
        Row: {
          created_at: string
          id: string
          study_type: string
          user_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          study_type: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          study_type?: string
          user_id?: string
        }
        Relationships: []
      }
      study_type_pool: {
        Row: {
          created_at: string
          group_name: string | null
          hierarchy_rank: number
          id: string
          specificity_weight: number
          study_type: string
          user_id: string
        }
        Insert: {
          created_at?: string
          group_name?: string | null
          hierarchy_rank?: number
          id?: string
          specificity_weight?: number
          study_type: string
          user_id: string
        }
        Update: {
          created_at?: string
          group_name?: string | null
          hierarchy_rank?: number
          id?: string
          specificity_weight?: number
          study_type?: string
          user_id?: string
        }
        Relationships: []
      }
      subscription_events: {
        Row: {
          created_at: string
          event_type: string
          id: string
          metadata: Json
          payload: Json
          processed_at: string | null
          provider: string
          provider_event_id: string
          subscription_id: string | null
          user_id: string | null
        }
        Insert: {
          created_at?: string
          event_type: string
          id?: string
          metadata?: Json
          payload: Json
          processed_at?: string | null
          provider: string
          provider_event_id: string
          subscription_id?: string | null
          user_id?: string | null
        }
        Update: {
          created_at?: string
          event_type?: string
          id?: string
          metadata?: Json
          payload?: Json
          processed_at?: string | null
          provider?: string
          provider_event_id?: string
          subscription_id?: string | null
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "subscription_events_subscription_id_fkey"
            columns: ["subscription_id"]
            isOneToOne: false
            referencedRelation: "subscriptions"
            referencedColumns: ["id"]
          },
        ]
      }
      subscriptions: {
        Row: {
          cancel_at_period_end: boolean
          canceled_at: string | null
          created_at: string
          current_period_end: string | null
          current_period_start: string | null
          id: string
          metadata: Json
          plan: string | null
          provider: string
          provider_customer_id: string | null
          provider_price_id: string | null
          provider_product_id: string | null
          provider_subscription_id: string | null
          quantity: number
          status: string
          updated_at: string
          user_id: string | null
        }
        Insert: {
          cancel_at_period_end?: boolean
          canceled_at?: string | null
          created_at?: string
          current_period_end?: string | null
          current_period_start?: string | null
          id?: string
          metadata?: Json
          plan?: string | null
          provider: string
          provider_customer_id?: string | null
          provider_price_id?: string | null
          provider_product_id?: string | null
          provider_subscription_id?: string | null
          quantity?: number
          status: string
          updated_at?: string
          user_id?: string | null
        }
        Update: {
          cancel_at_period_end?: boolean
          canceled_at?: string | null
          created_at?: string
          current_period_end?: string | null
          current_period_start?: string | null
          id?: string
          metadata?: Json
          plan?: string | null
          provider?: string
          provider_customer_id?: string | null
          provider_price_id?: string | null
          provider_product_id?: string | null
          provider_subscription_id?: string | null
          quantity?: number
          status?: string
          updated_at?: string
          user_id?: string | null
        }
        Relationships: []
      }
      synonym_pool: {
        Row: {
          canonical_term: string
          created_at: string
          id: string
          synonyms: string[]
          user_id: string
        }
        Insert: {
          canonical_term: string
          created_at?: string
          id?: string
          synonyms?: string[]
          user_id: string
        }
        Update: {
          canonical_term?: string
          created_at?: string
          id?: string
          synonyms?: string[]
          user_id?: string
        }
        Relationships: []
      }
      tags: {
        Row: {
          color: string | null
          created_at: string
          id: string
          name: string
          user_id: string
        }
        Insert: {
          color?: string | null
          created_at?: string
          id?: string
          name: string
          user_id: string
        }
        Update: {
          color?: string | null
          created_at?: string
          id?: string
          name?: string
          user_id?: string
        }
        Relationships: []
      }
      usage_counters: {
        Row: {
          created_at: string
          feature: string
          id: string
          metadata: Json
          period_end: string | null
          period_start: string
          period_type: string
          reserved: number
          updated_at: string
          used: number
          user_id: string
        }
        Insert: {
          created_at?: string
          feature: string
          id?: string
          metadata?: Json
          period_end?: string | null
          period_start: string
          period_type: string
          reserved?: number
          updated_at?: string
          used?: number
          user_id: string
        }
        Update: {
          created_at?: string
          feature?: string
          id?: string
          metadata?: Json
          period_end?: string | null
          period_start?: string
          period_type?: string
          reserved?: number
          updated_at?: string
          used?: number
          user_id?: string
        }
        Relationships: []
      }
      usage_credits: {
        Row: {
          created_at: string
          expires_at: string | null
          feature: string
          id: string
          metadata: Json
          provider: string | null
          provider_reference_id: string | null
          quantity_granted: number
          quantity_remaining: number
          source: string
          updated_at: string
          user_id: string
        }
        Insert: {
          created_at?: string
          expires_at?: string | null
          feature?: string
          id?: string
          metadata?: Json
          provider?: string | null
          provider_reference_id?: string | null
          quantity_granted: number
          quantity_remaining: number
          source: string
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          expires_at?: string | null
          feature?: string
          id?: string
          metadata?: Json
          provider?: string | null
          provider_reference_id?: string | null
          quantity_granted?: number
          quantity_remaining?: number
          source?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      user_ai_preferences: {
        Row: {
          created_at: string
          preferred_model_id: string
          preferred_reasoning_level: string | null
          updated_at: string
          user_id: string
        }
        Insert: {
          created_at?: string
          preferred_model_id: string
          preferred_reasoning_level?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          preferred_model_id?: string
          preferred_reasoning_level?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "user_ai_preferences_preferred_model_id_fkey"
            columns: ["preferred_model_id"]
            isOneToOne: false
            referencedRelation: "ai_model_catalog"
            referencedColumns: ["id"]
          },
        ]
      }
      user_entitlements: {
        Row: {
          ai_lifetime_quota: number
          ai_model_selection_enabled: boolean
          ai_monthly_quota: number
          billing_customer_id: string | null
          billing_provider: string | null
          billing_subscription_id: string | null
          created_at: string
          current_period_end: string | null
          current_period_start: string | null
          id: string
          labs_team_enabled: boolean
          metadata: Json
          paper_limit: number
          plan: string
          plan_status: string
          premium_taxonomy_enabled: boolean
          storage_quota_bytes: number
          updated_at: string
          user_id: string
        }
        Insert: {
          ai_lifetime_quota?: number
          ai_model_selection_enabled?: boolean
          ai_monthly_quota?: number
          billing_customer_id?: string | null
          billing_provider?: string | null
          billing_subscription_id?: string | null
          created_at?: string
          current_period_end?: string | null
          current_period_start?: string | null
          id?: string
          labs_team_enabled?: boolean
          metadata?: Json
          paper_limit?: number
          plan?: string
          plan_status?: string
          premium_taxonomy_enabled?: boolean
          storage_quota_bytes?: number
          updated_at?: string
          user_id: string
        }
        Update: {
          ai_lifetime_quota?: number
          ai_model_selection_enabled?: boolean
          ai_monthly_quota?: number
          billing_customer_id?: string | null
          billing_provider?: string | null
          billing_subscription_id?: string | null
          created_at?: string
          current_period_end?: string | null
          current_period_start?: string | null
          id?: string
          labs_team_enabled?: boolean
          metadata?: Json
          paper_limit?: number
          plan?: string
          plan_status?: string
          premium_taxonomy_enabled?: boolean
          storage_quota_bytes?: number
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      user_storage_usage: {
        Row: {
          created_at: string
          updated_at: string
          used_bytes: number
          user_id: string
        }
        Insert: {
          created_at?: string
          updated_at?: string
          used_bytes?: number
          user_id: string
        }
        Update: {
          created_at?: string
          updated_at?: string
          used_bytes?: number
          user_id?: string
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      attachment_cleanup_path_is_safe: {
        Args: { p_file_path: string; p_paper_id: string; p_user_id: string }
        Returns: boolean
      }
      attachment_object_has_live_metadata: {
        Args: { p_name: string }
        Returns: boolean
      }
      author_identity_effective_root: {
        Args: { p_identity_id: string; p_user_id: string }
        Returns: string
      }
      bulk_add_paper_projects: {
        Args: { p_paper_ids: string[]; p_project_ids: string[] }
        Returns: undefined
      }
      bulk_add_paper_tags: {
        Args: { p_paper_ids: string[]; p_tag_ids: string[] }
        Returns: undefined
      }
      bulk_set_paper_projects: {
        Args: { p_paper_ids: string[]; p_project_ids: string[] }
        Returns: undefined
      }
      bulk_set_paper_tags: {
        Args: { p_paper_ids: string[]; p_tag_ids: string[] }
        Returns: undefined
      }
      bulk_update_keywords: { Args: { updates: Json }; Returns: undefined }
      bulk_update_study_types: { Args: { updates: Json }; Returns: undefined }
      can_use_assistant_pilot: { Args: never; Returns: boolean }
      claim_assistant_request: {
        Args: {
          p_attempt_id: string
          p_fingerprint: string
          p_request_id: string
        }
        Returns: {
          outcome: string
          retry_after_seconds: number
          unit_returned: boolean
        }[]
      }
      clear_current_user_ai_model: {
        Args: never
        Returns: {
          cleared: boolean
          reason: string
        }[]
      }
      clear_current_user_ai_reasoning: {
        Args: never
        Returns: {
          cleared: boolean
          reason: string
        }[]
      }
      consume_ai_quota: {
        Args: { p_user_id: string }
        Returns: {
          allowed: boolean
          period_type: string
          plan: string
          quota: number
          reason: string
          remaining: number
          reset_at: string
          used: number
        }[]
      }
      create_author_identity_from_mention: {
        Args: {
          p_author_index: number
          p_expected_author: string
          p_paper_id: string
          p_preferred_name?: string
          p_replace_stale_existing?: boolean
        }
        Returns: Json
      }
      delete_attachment_with_cleanup: {
        Args: { p_attachment_id: string }
        Returns: undefined
      }
      delete_empty_author_identity: {
        Args: { p_identity_id: string }
        Returns: boolean
      }
      delete_papers_with_attachment_cleanup: {
        Args: { p_paper_ids: string[] }
        Returns: {
          deleted_count: number
          queued_count: number
        }[]
      }
      evidence_create_study_from_paper: {
        Args: {
          p_design_profile: string
          p_label: string
          p_link_status: string
          p_paper_id: string
          p_request_id: string
        }
        Returns: Json
      }
      evidence_delete_study: {
        Args: {
          p_expected_version: number
          p_request_id: string
          p_study_id: string
        }
        Returns: Json
      }
      evidence_locate_quote: {
        Args: { p_quotes: string[]; p_snapshot: string }
        Returns: {
          match_count: number
          normalized_length: number
          ord: number
          problems: string[]
          starts: number[]
          status: string
        }[]
      }
      evidence_normalize_v1: { Args: { p_text: string }; Returns: string }
      evidence_rebase_source: {
        Args: {
          p_expected_abstract_sha256: string
          p_expected_version: number
          p_paper_id: string
          p_request_id: string
          p_study_id: string
        }
        Returns: Json
      }
      evidence_records_assert_writable: { Args: never; Returns: undefined }
      evidence_review_fields: {
        Args: {
          p_action: string
          p_expected_value_version: number
          p_expected_version: number
          p_note: string
          p_request_id: string
          p_study_id: string
          p_value_id: string
        }
        Returns: Json
      }
      evidence_save_changes: {
        Args: {
          p_changes: Json
          p_expected_version: number
          p_request_id: string
          p_study_id: string
        }
        Returns: Json
      }
      evidence_set_link: {
        Args: {
          p_action: string
          p_expected_version: number
          p_paper_id: string
          p_request_id: string
          p_study_id: string
        }
        Returns: Json
      }
      evidence_state_reference_problems: {
        Args: {
          p_examined: number
          p_state: string
          p_supports: number
          p_unavailable: number
        }
        Returns: string[]
      }
      evidence_update_study: {
        Args: {
          p_design_profile: string
          p_expected_version: number
          p_label: string
          p_notes: string
          p_request_id: string
          p_study_id: string
        }
        Returns: Json
      }
      evidence_value_digest: {
        Args: { p_user_id: string; p_value_id: string }
        Returns: Json
      }
      filter_papers_by_keywords: {
        Args: { p_keywords: string[]; p_user_id: string }
        Returns: {
          paper_id: string
        }[]
      }
      finalize_attachment_upload: {
        Args: {
          p_file_name: string
          p_file_path: string
          p_file_type: string
          p_paper_id: string
          p_size_bytes: number
        }
        Returns: {
          attachment_created_at: string
          attachment_file_name: string
          attachment_file_path: string
          attachment_file_type: string
          attachment_id: string
          attachment_paper_id: string
          attachment_size_bytes: number
          attachment_user_id: string
          status: string
        }[]
      }
      get_ai_quota_status: {
        Args: { p_user_id: string }
        Returns: {
          allowed: boolean
          is_exempt: boolean
          period_type: string
          plan: string
          plan_status: string
          quota: number
          reason: string
          remaining: number
          reset_at: string
          used: number
        }[]
      }
      get_current_user_access: {
        Args: never
        Returns: {
          ai_quota_exempt: boolean
          can_select_ai_model: boolean
          can_view_provider_quota: boolean
          is_internal: boolean
          labs_team_enabled: boolean
          plan: string
          plan_status: string
          premium_taxonomy_enabled: boolean
          role: string
        }[]
      }
      get_duplicate_papers: { Args: never; Returns: Json }
      get_keyword_options: {
        Args: {
          p_paper_ids?: string[]
          p_study_types?: string[]
          p_user_id: string
          p_year_from?: number
          p_year_to?: number
        }
        Returns: {
          keyword: string
        }[]
      }
      link_author_mention_to_identity: {
        Args: {
          p_author_index: number
          p_expected_author: string
          p_identity_id: string
          p_paper_id: string
          p_replace_existing?: boolean
          p_resolution_basis?: string
        }
        Returns: Json
      }
      merge_author_identities: {
        Args: { p_source_identity_id: string; p_target_identity_id: string }
        Returns: Json
      }
      merge_exact_duplicates: {
        Args: { p_discard_ids: string[]; p_keep_id: string }
        Returns: undefined
      }
      refund_ai_quota: {
        Args: { p_user_id: string }
        Returns: {
          period_type: string
          refunded: boolean
          used: number
        }[]
      }
      safe_bulk_insert_papers: {
        Args: { p_papers: Json; p_user_id: string }
        Returns: Json
      }
      search_library_structured: { Args: { p_request: Json }; Returns: Json }
      search_papers: {
        Args: {
          p_limit?: number
          p_offset?: number
          p_query: string
          p_user_id: string
        }
        Returns: {
          matched_abstract: boolean
          matched_authors: boolean
          matched_journal: boolean
          matched_keywords: boolean
          matched_notes: boolean
          matched_title: boolean
          paper_id: string
          rank: number
        }[]
      }
      search_papers_short: {
        Args: { p_query: string; p_user_id: string }
        Returns: {
          matched_abstract: boolean
          matched_authors: boolean
          matched_journal: boolean
          matched_keywords: boolean
          matched_notes: boolean
          matched_title: boolean
          paper_id: string
        }[]
      }
      set_current_user_ai_model: {
        Args: { p_model_id: string }
        Returns: {
          display_name: string
          preferred_model_id: string
          provider: string
          reason: string
          reasoning_reset: boolean
          saved: boolean
          updated_at: string
        }[]
      }
      set_current_user_ai_reasoning: {
        Args: { p_reasoning_level: string }
        Returns: {
          preferred_model_id: string
          preferred_reasoning_level: string
          reason: string
          saved: boolean
          updated_at: string
        }[]
      }
      set_paper_projects: {
        Args: { p_paper_id: string; p_project_ids: string[] }
        Returns: undefined
      }
      set_paper_tags: {
        Args: { p_paper_id: string; p_tag_ids: string[] }
        Returns: undefined
      }
      settle_assistant_request: {
        Args: {
          p_attempt_id: string
          p_fingerprint: string
          p_outcome: string
          p_request_id: string
          p_user_id: string
        }
        Returns: {
          outcome: string
          owned: boolean
          unit_returned: boolean
        }[]
      }
      start_assistant_request: {
        Args: { p_attempt_id: string; p_request_id: string }
        Returns: {
          outcome: string
          period_type: string
          plan: string
          quota: number
          reason: string
          remaining: number
          reset_at: string
          used: number
        }[]
      }
      unlink_author_mention_identity: {
        Args: { p_author_index: number; p_paper_id: string }
        Returns: boolean
      }
      unmerge_author_identity: {
        Args: { p_source_identity_id: string }
        Returns: boolean
      }
      validate_author_mention_for_identity: {
        Args: {
          p_author_index: number
          p_expected_author: string
          p_paper_id: string
          p_user_id: string
        }
        Returns: string
      }
    }
    Enums: {
      [_ in never]: never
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
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never,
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
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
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
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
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
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never,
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
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {},
  },
} as const
