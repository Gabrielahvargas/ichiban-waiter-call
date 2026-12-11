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
    PostgrestVersion: "14.17"
  }
  public: {
    Tables: {
      admin_pin: {
        Row: {
          id: string
          pin_hash: string
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          id?: string
          pin_hash: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          id?: string
          pin_hash?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: []
      }
      admin_pin_attempts: {
        Row: {
          attempted_at: string
          id: string
          screen_id: string | null
          success: boolean
        }
        ComputedFields: never
        Insert: {
          attempted_at?: string
          id?: string
          screen_id?: string | null
          success: boolean
        }
        Update: {
          attempted_at?: string
          id?: string
          screen_id?: string | null
          success?: boolean
        }
        Relationships: []
      }
      app_settings: {
        Row: {
          attended_card_seconds: number
          custom_sound_url: string | null
          dinner_start_hour: number
          gateway_external_id: string | null
          id: string
          integration_status: string
          local_red_seconds: number
          log_retention_days: number
          new_call_rule: string
          output_mode: string
          shared_light_alert_color: string
          shared_light_color: string
          shared_light_device_id: string | null
          shared_light_device_ids: string[]
          shared_light_device_name: string
          shared_light_relinked_at: string | null
          sound_alerts: string
          sound_id: string
          sound_volume: number
          timezone: string
          updated_at: string
          wait_threshold_seconds: number
        }
        ComputedFields: never
        Insert: {
          attended_card_seconds?: number
          custom_sound_url?: string | null
          dinner_start_hour?: number
          gateway_external_id?: string | null
          id?: string
          integration_status?: string
          local_red_seconds?: number
          log_retention_days?: number
          new_call_rule?: string
          output_mode?: string
          shared_light_alert_color?: string
          shared_light_color?: string
          shared_light_device_id?: string | null
          shared_light_device_ids?: string[]
          shared_light_device_name?: string
          shared_light_relinked_at?: string | null
          sound_alerts?: string
          sound_id?: string
          sound_volume?: number
          timezone?: string
          updated_at?: string
          wait_threshold_seconds?: number
        }
        Update: {
          attended_card_seconds?: number
          custom_sound_url?: string | null
          dinner_start_hour?: number
          gateway_external_id?: string | null
          id?: string
          integration_status?: string
          local_red_seconds?: number
          log_retention_days?: number
          new_call_rule?: string
          output_mode?: string
          shared_light_alert_color?: string
          shared_light_color?: string
          shared_light_device_id?: string | null
          shared_light_device_ids?: string[]
          shared_light_device_name?: string
          shared_light_relinked_at?: string | null
          sound_alerts?: string
          sound_id?: string
          sound_volume?: number
          timezone?: string
          updated_at?: string
          wait_threshold_seconds?: number
        }
        Relationships: []
      }
      bulbs: {
        Row: {
          bulb_code: string
          created_at: string
          external_id: string | null
          id: string
          table_number: number
        }
        ComputedFields: never
        Insert: {
          bulb_code: string
          created_at?: string
          external_id?: string | null
          id?: string
          table_number: number
        }
        Update: {
          bulb_code?: string
          created_at?: string
          external_id?: string | null
          id?: string
          table_number?: number
        }
        Relationships: [
          {
            foreignKeyName: "bulbs_table_number_fkey"
            columns: ["table_number"]
            isOneToOne: false
            referencedRelation: "dining_tables"
            referencedColumns: ["table_number"]
          },
        ]
      }
      button_events: {
        Row: {
          button: number
          call_id: string | null
          click_type: string | null
          device_id: string | null
          environment: Database["public"]["Enums"]["app_env"]
          id: string
          idempotency_key: string
          received_at: string
          result: string | null
          source: string
          table_number: number
        }
        ComputedFields: never
        Insert: {
          button: number
          call_id?: string | null
          click_type?: string | null
          device_id?: string | null
          environment?: Database["public"]["Enums"]["app_env"]
          id?: string
          idempotency_key: string
          received_at?: string
          result?: string | null
          source?: string
          table_number: number
        }
        Update: {
          button?: number
          call_id?: string | null
          click_type?: string | null
          device_id?: string | null
          environment?: Database["public"]["Enums"]["app_env"]
          id?: string
          idempotency_key?: string
          received_at?: string
          result?: string | null
          source?: string
          table_number?: number
        }
        Relationships: []
      }
      calls: {
        Row: {
          assigned_waiter_id: string | null
          assigned_waiter_name: string | null
          attended_at: string | null
          attended_by: string | null
          called_at: string
          cooldown_until: string | null
          created_at: string
          duration_seconds: number | null
          environment: Database["public"]["Enums"]["app_env"]
          id: string
          service_date: string | null
          shift: Database["public"]["Enums"]["app_shift"] | null
          status: Database["public"]["Enums"]["call_status"]
          table_number: number
        }
        ComputedFields: never
        Insert: {
          assigned_waiter_id?: string | null
          assigned_waiter_name?: string | null
          attended_at?: string | null
          attended_by?: string | null
          called_at?: string
          cooldown_until?: string | null
          created_at?: string
          duration_seconds?: number | null
          environment?: Database["public"]["Enums"]["app_env"]
          id?: string
          service_date?: string | null
          shift?: Database["public"]["Enums"]["app_shift"] | null
          status?: Database["public"]["Enums"]["call_status"]
          table_number: number
        }
        Update: {
          assigned_waiter_id?: string | null
          assigned_waiter_name?: string | null
          attended_at?: string | null
          attended_by?: string | null
          called_at?: string
          cooldown_until?: string | null
          created_at?: string
          duration_seconds?: number | null
          environment?: Database["public"]["Enums"]["app_env"]
          id?: string
          service_date?: string | null
          shift?: Database["public"]["Enums"]["app_shift"] | null
          status?: Database["public"]["Enums"]["call_status"]
          table_number?: number
        }
        Relationships: [
          {
            foreignKeyName: "calls_assigned_waiter_id_fkey"
            columns: ["assigned_waiter_id"]
            isOneToOne: false
            referencedRelation: "waiters"
            referencedColumns: ["id"]
          },
        ]
      }
      dining_tables: {
        Row: {
          alert_bulb_code: string
          attend_button: number
          attend_click_type: string
          button_device_external_id: string | null
          call_button: number
          call_click_type: string
          created_at: string
          gateway_external_id: string | null
          id: string
          light_group_id: string | null
          safety_color: string
          table_number: number
          tuya_cursor_ms: number | null
        }
        ComputedFields: never
        Insert: {
          alert_bulb_code: string
          attend_button?: number
          attend_click_type?: string
          button_device_external_id?: string | null
          call_button?: number
          call_click_type?: string
          created_at?: string
          gateway_external_id?: string | null
          id?: string
          light_group_id?: string | null
          safety_color?: string
          table_number: number
          tuya_cursor_ms?: number | null
        }
        Update: {
          alert_bulb_code?: string
          attend_button?: number
          attend_click_type?: string
          button_device_external_id?: string | null
          call_button?: number
          call_click_type?: string
          created_at?: string
          gateway_external_id?: string | null
          id?: string
          light_group_id?: string | null
          safety_color?: string
          table_number?: number
          tuya_cursor_ms?: number | null
        }
        Relationships: []
      }
      display_screens: {
        Row: {
          created_at: string
          device_token_hash: string | null
          environment: Database["public"]["Enums"]["app_env"]
          id: string
          last_seen_at: string | null
          name: string
          orientation: string
          paired_at: string | null
          pairing_code: string | null
          pairing_code_expires_at: string | null
          table_numbers: number[] | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          device_token_hash?: string | null
          environment?: Database["public"]["Enums"]["app_env"]
          id?: string
          last_seen_at?: string | null
          name: string
          orientation?: string
          paired_at?: string | null
          pairing_code?: string | null
          pairing_code_expires_at?: string | null
          table_numbers?: number[] | null
          updated_at?: string
        }
        Update: {
          created_at?: string
          device_token_hash?: string | null
          environment?: Database["public"]["Enums"]["app_env"]
          id?: string
          last_seen_at?: string | null
          name?: string
          orientation?: string
          paired_at?: string | null
          pairing_code?: string | null
          pairing_code_expires_at?: string | null
          table_numbers?: number[] | null
          updated_at?: string
        }
        Relationships: []
      }
      lighting_commands: {
        Row: {
          action: string
          bulb_code: string | null
          color: string | null
          created_at: string
          dispatch_status: string
          duration_ms: number | null
          environment: Database["public"]["Enums"]["app_env"]
          id: string
          target: string
        }
        ComputedFields: never
        Insert: {
          action: string
          bulb_code?: string | null
          color?: string | null
          created_at?: string
          dispatch_status?: string
          duration_ms?: number | null
          environment?: Database["public"]["Enums"]["app_env"]
          id?: string
          target: string
        }
        Update: {
          action?: string
          bulb_code?: string | null
          color?: string | null
          created_at?: string
          dispatch_status?: string
          duration_ms?: number | null
          environment?: Database["public"]["Enums"]["app_env"]
          id?: string
          target?: string
        }
        Relationships: []
      }
      music_orders: {
        Row: {
          button: number | null
          button_event_id: string
          claimed_at: string | null
          created_at: string
          detail: string | null
          duration_seconds: number
          environment: Database["public"]["Enums"]["app_env"]
          expires_at: string
          finished_at: string | null
          gesture: string | null
          id: string
          rule_id: string | null
          screen_id: string
          started_at: string | null
          status: string
          table_number: number
          target_kind: string
          track_id: string | null
          track_name: string | null
          track_path: string
        }
        ComputedFields: never
        Insert: {
          button?: number | null
          button_event_id: string
          claimed_at?: string | null
          created_at?: string
          detail?: string | null
          duration_seconds: number
          environment: Database["public"]["Enums"]["app_env"]
          expires_at: string
          finished_at?: string | null
          gesture?: string | null
          id?: string
          rule_id?: string | null
          screen_id: string
          started_at?: string | null
          status?: string
          table_number: number
          target_kind?: string
          track_id?: string | null
          track_name?: string | null
          track_path: string
        }
        Update: {
          button?: number | null
          button_event_id?: string
          claimed_at?: string | null
          created_at?: string
          detail?: string | null
          duration_seconds?: number
          environment?: Database["public"]["Enums"]["app_env"]
          expires_at?: string
          finished_at?: string | null
          gesture?: string | null
          id?: string
          rule_id?: string | null
          screen_id?: string
          started_at?: string | null
          status?: string
          table_number?: number
          target_kind?: string
          track_id?: string | null
          track_name?: string | null
          track_path?: string
        }
        Relationships: [
          {
            foreignKeyName: "music_orders_button_event_id_fkey"
            columns: ["button_event_id"]
            isOneToOne: false
            referencedRelation: "button_events"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "music_orders_rule_id_fkey"
            columns: ["rule_id"]
            isOneToOne: false
            referencedRelation: "music_rules"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "music_orders_screen_id_fkey"
            columns: ["screen_id"]
            isOneToOne: false
            referencedRelation: "display_screens"
            referencedColumns: ["id"]
          },
        ]
      }
      music_playback_log: {
        Row: {
          at: string
          button_event_id: string | null
          detail: string | null
          event: string
          id: string
          order_id: string | null
          screen_id: string | null
          table_number: number | null
        }
        ComputedFields: never
        Insert: {
          at?: string
          button_event_id?: string | null
          detail?: string | null
          event: string
          id?: string
          order_id?: string | null
          screen_id?: string | null
          table_number?: number | null
        }
        Update: {
          at?: string
          button_event_id?: string | null
          detail?: string | null
          event?: string
          id?: string
          order_id?: string | null
          screen_id?: string | null
          table_number?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "music_playback_log_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "music_orders"
            referencedColumns: ["id"]
          },
        ]
      }
      music_rules: {
        Row: {
          button: number
          created_at: string
          duration_seconds: number
          enabled: boolean
          environment: Database["public"]["Enums"]["app_env"]
          gesture: string
          id: string
          table_number: number
          target_kind: string
          target_screen_id: string | null
          track_duration_seconds: number | null
          track_id: string | null
          track_name: string | null
          track_path: string | null
          trigger: string | null
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          button: number
          created_at?: string
          duration_seconds: number
          enabled?: boolean
          environment?: Database["public"]["Enums"]["app_env"]
          gesture: string
          id?: string
          table_number: number
          target_kind?: string
          target_screen_id?: string | null
          track_duration_seconds?: number | null
          track_id?: string | null
          track_name?: string | null
          track_path?: string | null
          trigger?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          button?: number
          created_at?: string
          duration_seconds?: number
          enabled?: boolean
          environment?: Database["public"]["Enums"]["app_env"]
          gesture?: string
          id?: string
          table_number?: number
          target_kind?: string
          target_screen_id?: string | null
          track_duration_seconds?: number | null
          track_id?: string | null
          track_name?: string | null
          track_path?: string | null
          trigger?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "music_rules_table_number_fkey"
            columns: ["table_number"]
            isOneToOne: false
            referencedRelation: "dining_tables"
            referencedColumns: ["table_number"]
          },
          {
            foreignKeyName: "music_rules_target_screen_id_fkey"
            columns: ["target_screen_id"]
            isOneToOne: false
            referencedRelation: "display_screens"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "music_rules_track_id_fkey"
            columns: ["track_id"]
            isOneToOne: false
            referencedRelation: "music_tracks"
            referencedColumns: ["id"]
          },
        ]
      }
      music_screen_status: {
        Row: {
          audio_state: string
          screen_id: string
          table_number: number | null
          track_name: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          audio_state?: string
          screen_id: string
          table_number?: number | null
          track_name?: string | null
          updated_at?: string
        }
        Update: {
          audio_state?: string
          screen_id?: string
          table_number?: number | null
          track_name?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "music_screen_status_screen_id_fkey"
            columns: ["screen_id"]
            isOneToOne: true
            referencedRelation: "display_screens"
            referencedColumns: ["id"]
          },
        ]
      }
      music_tracks: {
        Row: {
          created_at: string
          created_by: string | null
          duration_seconds: number | null
          environment: Database["public"]["Enums"]["app_env"]
          file_name: string
          id: string
          size_bytes: number | null
          storage_path: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string | null
          duration_seconds?: number | null
          environment?: Database["public"]["Enums"]["app_env"]
          file_name: string
          id?: string
          size_bytes?: number | null
          storage_path: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          duration_seconds?: number | null
          environment?: Database["public"]["Enums"]["app_env"]
          file_name?: string
          id?: string
          size_bytes?: number | null
          storage_path?: string
        }
        Relationships: []
      }
      profiles: {
        Row: {
          created_at: string
          display_name: string | null
          email: string | null
          id: string
          language: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          display_name?: string | null
          email?: string | null
          id: string
          language?: string
        }
        Update: {
          created_at?: string
          display_name?: string | null
          email?: string | null
          id?: string
          language?: string
        }
        Relationships: []
      }
      sales_category_rules: {
        Row: {
          created_at: string
          id: string
          match_type: string
          pattern: string
          priority: number
          target: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          match_type?: string
          pattern: string
          priority?: number
          target: string
        }
        Update: {
          created_at?: string
          id?: string
          match_type?: string
          pattern?: string
          priority?: number
          target?: string
        }
        Relationships: []
      }
      sales_cron_token: {
        Row: {
          id: string
          token: string
        }
        ComputedFields: never
        Insert: {
          id?: string
          token?: string
        }
        Update: {
          id?: string
          token?: string
        }
        Relationships: []
      }
      sales_items: {
        Row: {
          amount: number
          created_at: string
          environment: Database["public"]["Enums"]["app_env"]
          external_id: string
          id: string
          product_name: string
          quantity: number
          service_date: string | null
          shift: Database["public"]["Enums"]["app_shift"] | null
          sold_at: string
          tabit_category: string | null
          waiter_external_id: string | null
          waiter_name: string | null
        }
        ComputedFields: never
        Insert: {
          amount?: number
          created_at?: string
          environment?: Database["public"]["Enums"]["app_env"]
          external_id: string
          id?: string
          product_name: string
          quantity?: number
          service_date?: string | null
          shift?: Database["public"]["Enums"]["app_shift"] | null
          sold_at: string
          tabit_category?: string | null
          waiter_external_id?: string | null
          waiter_name?: string | null
        }
        Update: {
          amount?: number
          created_at?: string
          environment?: Database["public"]["Enums"]["app_env"]
          external_id?: string
          id?: string
          product_name?: string
          quantity?: number
          service_date?: string | null
          shift?: Database["public"]["Enums"]["app_shift"] | null
          sold_at?: string
          tabit_category?: string | null
          waiter_external_id?: string | null
          waiter_name?: string | null
        }
        Relationships: []
      }
      sales_sync_runs: {
        Row: {
          environment: Database["public"]["Enums"]["app_env"]
          error: string | null
          finished_at: string | null
          id: string
          items_upserted: number
          started_at: string
          status: string
          trigger: string
        }
        ComputedFields: never
        Insert: {
          environment?: Database["public"]["Enums"]["app_env"]
          error?: string | null
          finished_at?: string | null
          id?: string
          items_upserted?: number
          started_at?: string
          status?: string
          trigger?: string
        }
        Update: {
          environment?: Database["public"]["Enums"]["app_env"]
          error?: string | null
          finished_at?: string | null
          id?: string
          items_upserted?: number
          started_at?: string
          status?: string
          trigger?: string
        }
        Relationships: []
      }
      sales_sync_state: {
        Row: {
          consecutive_failures: number
          cursor: string | null
          environment: Database["public"]["Enums"]["app_env"]
          last_attempt_at: string | null
          last_error: string | null
          last_success_at: string | null
          next_attempt_at: string | null
          source: string
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          consecutive_failures?: number
          cursor?: string | null
          environment: Database["public"]["Enums"]["app_env"]
          last_attempt_at?: string | null
          last_error?: string | null
          last_success_at?: string | null
          next_attempt_at?: string | null
          source?: string
          status?: string
          updated_at?: string
        }
        Update: {
          consecutive_failures?: number
          cursor?: string | null
          environment?: Database["public"]["Enums"]["app_env"]
          last_attempt_at?: string | null
          last_error?: string | null
          last_success_at?: string | null
          next_attempt_at?: string | null
          source?: string
          status?: string
          updated_at?: string
        }
        Relationships: []
      }
      sales_waiters: {
        Row: {
          environment: Database["public"]["Enums"]["app_env"]
          external_id: string
          id: string
          name: string
          updated_at: string
          waiter_id: string | null
        }
        ComputedFields: never
        Insert: {
          environment?: Database["public"]["Enums"]["app_env"]
          external_id: string
          id?: string
          name: string
          updated_at?: string
          waiter_id?: string | null
        }
        Update: {
          environment?: Database["public"]["Enums"]["app_env"]
          external_id?: string
          id?: string
          name?: string
          updated_at?: string
          waiter_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "sales_waiters_waiter_id_fkey"
            columns: ["waiter_id"]
            isOneToOne: false
            referencedRelation: "waiters"
            referencedColumns: ["id"]
          },
        ]
      }
      screen_pin_sessions: {
        Row: {
          created_at: string
          expires_at: string
          screen_id: string
          token_hash: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          expires_at: string
          screen_id: string
          token_hash: string
        }
        Update: {
          created_at?: string
          expires_at?: string
          screen_id?: string
          token_hash?: string
        }
        Relationships: [
          {
            foreignKeyName: "screen_pin_sessions_screen_id_fkey"
            columns: ["screen_id"]
            isOneToOne: false
            referencedRelation: "display_screens"
            referencedColumns: ["id"]
          },
        ]
      }
      show_runs: {
        Row: {
          id: string
          started_at: string
          stop_at: string | null
          stopped_at: string | null
        }
        ComputedFields: never
        Insert: {
          id?: string
          started_at?: string
          stop_at?: string | null
          stopped_at?: string | null
        }
        Update: {
          id?: string
          started_at?: string
          stop_at?: string | null
          stopped_at?: string | null
        }
        Relationships: []
      }
      tablet_table_claims: {
        Row: {
          active: boolean
          claimed_at: string
          environment: Database["public"]["Enums"]["app_env"]
          last_seen_at: string
          original_state: Json | null
          screen_id: string
          table_number: number
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          claimed_at?: string
          environment: Database["public"]["Enums"]["app_env"]
          last_seen_at?: string
          original_state?: Json | null
          screen_id: string
          table_number: number
        }
        Update: {
          active?: boolean
          claimed_at?: string
          environment?: Database["public"]["Enums"]["app_env"]
          last_seen_at?: string
          original_state?: Json | null
          screen_id?: string
          table_number?: number
        }
        Relationships: [
          {
            foreignKeyName: "tablet_table_claims_screen_id_fkey"
            columns: ["screen_id"]
            isOneToOne: false
            referencedRelation: "display_screens"
            referencedColumns: ["id"]
          },
        ]
      }
      tuya_event_log: {
        Row: {
          button: number | null
          click_type: string | null
          device_id: string | null
          error: string | null
          id: string
          raw: Json | null
          received_at: string
          result: string | null
          source: string
          table_number: number | null
        }
        ComputedFields: never
        Insert: {
          button?: number | null
          click_type?: string | null
          device_id?: string | null
          error?: string | null
          id?: string
          raw?: Json | null
          received_at?: string
          result?: string | null
          source?: string
          table_number?: number | null
        }
        Update: {
          button?: number | null
          click_type?: string | null
          device_id?: string | null
          error?: string | null
          id?: string
          raw?: Json | null
          received_at?: string
          result?: string | null
          source?: string
          table_number?: number | null
        }
        Relationships: []
      }
      user_roles: {
        Row: {
          id: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        ComputedFields: never
        Insert: {
          id?: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Update: {
          id?: string
          role?: Database["public"]["Enums"]["app_role"]
          user_id?: string
        }
        Relationships: []
      }
      waiter_assignments: {
        Row: {
          created_at: string
          created_by: string | null
          effective_from: string
          effective_to: string | null
          id: string
          service_date: string
          shift: Database["public"]["Enums"]["app_shift"]
          table_number: number
          updated_at: string
          waiter_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string | null
          effective_from?: string
          effective_to?: string | null
          id?: string
          service_date: string
          shift: Database["public"]["Enums"]["app_shift"]
          table_number: number
          updated_at?: string
          waiter_id: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          effective_from?: string
          effective_to?: string | null
          id?: string
          service_date?: string
          shift?: Database["public"]["Enums"]["app_shift"]
          table_number?: number
          updated_at?: string
          waiter_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "waiter_assignments_waiter_id_fkey"
            columns: ["waiter_id"]
            isOneToOne: false
            referencedRelation: "waiters"
            referencedColumns: ["id"]
          },
        ]
      }
      waiters: {
        Row: {
          active: boolean
          code: string | null
          created_at: string
          full_name: string
          id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          code?: string | null
          created_at?: string
          full_name: string
          id?: string
          updated_at?: string
        }
        Update: {
          active?: boolean
          code?: string | null
          created_at?: string
          full_name?: string
          id?: string
          updated_at?: string
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      admin_create_screen: {
        Args: {
          p_environment?: Database["public"]["Enums"]["app_env"]
          p_name: string
          p_tables?: number[]
        }
        Returns: Json
      }
      admin_pin_configured: {
        Args: Record<PropertyKey, never>
        Returns: boolean
      }
      admin_regenerate_pairing_code: {
        Args: { p_screen_id: string }
        Returns: Json
      }
      admin_set_pin: { Args: { p_pin: string }; Returns: Json }
      admin_set_table_assignment: {
        Args: {
          p_service_date: string
          p_shift: Database["public"]["Enums"]["app_shift"]
          p_table_number: number
          p_waiter_id: string
        }
        Returns: Json
      }
      claim_pairing_code: { Args: { p_code: string }; Returns: Json }
      current_service_slot: {
        Args: { p_at?: string }
        Returns: {
          service_date: string
          shift: Database["public"]["Enums"]["app_shift"]
        }[]
      }
      generate_pairing_code: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      has_role: {
        Args: {
          _role: Database["public"]["Enums"]["app_role"]
          _user_id: string
        }
        Returns: boolean
      }
      hash_token: { Args: { p_token: string }; Returns: string }
      ingest_button_event: {
        Args: {
          p_button: number
          p_click_type?: string
          p_device_id?: string
          p_environment: Database["public"]["Enums"]["app_env"]
          p_idempotency_key: string
          p_source?: string
          p_table_number: number
        }
        Returns: Json
      }
      is_team_member: { Args: { _user_id: string }; Returns: boolean }
      music_claim_order: {
        Args: { p_device_token: string; p_screen_id: string }
        Returns: Json
      }
      music_enqueue_from_event: {
        Args: { p_idempotency_key: string }
        Returns: Json
      }
      music_report: {
        Args: {
          p_detail?: string
          p_device_token: string
          p_event: string
          p_order_id: string
          p_screen_id: string
        }
        Returns: Json
      }
      music_screen_heartbeat: {
        Args: {
          p_audio_state: string
          p_device_token: string
          p_screen_id: string
          p_table_number?: number
          p_track_name?: string
        }
        Returns: Json
      }
      music_screen_ok: {
        Args: { p_device_token: string; p_screen_id: string }
        Returns: boolean
      }
      sales_cron_token_valid: { Args: { p_token: string }; Returns: boolean }
      screen_assignment_board: {
        Args: {
          p_pin_session: string
          p_screen_id: string
          p_service_date?: string
          p_shift?: Database["public"]["Enums"]["app_shift"]
        }
        Returns: Json
      }
      screen_session_valid: {
        Args: { p_pin_session: string; p_screen_id: string }
        Returns: boolean
      }
      screen_set_assignment: {
        Args: {
          p_pin_session: string
          p_screen_id: string
          p_service_date: string
          p_shift: Database["public"]["Enums"]["app_shift"]
          p_table_number: number
          p_waiter_id: string
        }
        Returns: Json
      }
      screen_set_orientation: {
        Args: {
          p_device_token: string
          p_orientation: string
          p_pin_session: string
          p_screen_id: string
        }
        Returns: Json
      }
      screen_state: {
        Args: { p_device_token: string; p_screen_id: string }
        Returns: Json
      }
      screen_verify_pin: {
        Args: { p_device_token: string; p_pin: string; p_screen_id: string }
        Returns: Json
      }
      set_table_assignment: {
        Args: {
          p_actor?: string
          p_service_date: string
          p_shift: Database["public"]["Enums"]["app_shift"]
          p_table_number: number
          p_waiter_id: string
        }
        Returns: Json
      }
      trigger_sales_sync: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
    }
    Enums: {
      app_env: "production" | "demo"
      app_role: "admin" | "staff"
      app_shift: "lunch" | "dinner"
      call_status: "pending" | "attended"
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
      app_env: ["production", "demo"],
      app_role: ["admin", "staff"],
      app_shift: ["lunch", "dinner"],
      call_status: ["pending", "attended"],
    },
  },
} as const
