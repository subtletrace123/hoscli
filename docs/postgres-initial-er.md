# PostgreSQLスキーマ ER図

この図は [`migrations/0001_initial_schema.sql`](../migrations/0001_initial_schema.sql) から [`migrations/0022_hospital_totp_credentials.sql`](../migrations/0022_hospital_totp_credentials.sql) までのPostgreSQLスキーマを表す。Azure移行を前提としたPostgreSQL案であり、旧Supabase構成図とは別の設計資料。

```mermaid
erDiagram
    CLINICS {
        uuid id PK
        text name
        text status
        timestamptz created_at
        timestamptz updated_at
    }

    ACCOUNTS {
        uuid id PK
        uuid clinic_id FK "clinic role only"
        text login_id UK
        text role
        text password_hash
        text status
        boolean must_change_password
        timestamptz password_changed_at
        timestamptz created_at
        timestamptz updated_at
    }

    SESSIONS {
        text id PK
        uuid account_id FK
        text access
        timestamptz authenticated_at
        timestamptz expires_at
        timestamptz revoked_at
        timestamptz created_at
    }

    RESERVATIONS {
        uuid id PK
        uuid clinic_id FK
        text reservation_number UK "unique per clinic"
        uuid idempotency_key UK "unique per clinic when present"
        text patient_name
        date birth_date
        text phone_number "optional"
        text referral_category
        date visit_date
        time visit_time
        text status
        integer version
        uuid created_by_account_id FK
        timestamptz created_at
        timestamptz updated_at
    }

    CLINIC_RESERVATION_COUNTERS {
        uuid clinic_id PK_FK
        bigint last_number
        timestamptz updated_at
    }

    CLINIC_NOTIFICATIONS {
        uuid id PK
        uuid clinic_id FK
        uuid reservation_id FK
        bigint reservation_event_id FK_UK
        text notification_type
        jsonb details
        timestamptz created_at
        timestamptz acknowledged_at
    }

    RESERVATION_EVENTS {
        bigint id PK
        uuid reservation_id FK
        uuid clinic_id FK
        text event_type
        text changed_by_role
        uuid changed_by_account_id FK
        timestamptz changed_at
        jsonb previous_values
        jsonb new_values
    }

    PRINT_JOBS {
        uuid id PK
        uuid clinic_id FK
        uuid reservation_id FK
        bigint reservation_event_id FK_UK
        text status
        integer attempt_count
        timestamptz lease_expires_at
        timestamptz created_at
        timestamptz updated_at
    }

    RESERVATION_SLOTS {
        date visit_date PK
        time visit_time PK
        text referral_category PK
        integer capacity
        integer reserved_count
        uuid configured_by_account_id FK
        timestamptz updated_at
    }

    CALENDAR_EXCEPTIONS {
        date calendar_date PK
        text exception_type
        text reason
        timestamptz created_at
    }

    ADMIN_TOTP_CREDENTIALS {
        uuid account_id PK_FK
        text secret_ciphertext
        bigint last_accepted_counter
        timestamptz created_at
    }

    HOSPITAL_TOTP_CREDENTIALS {
        uuid account_id PK_FK
        text secret_ciphertext
        bigint last_accepted_counter
        timestamptz created_at
    }

    CLINICS ||--o{ ACCOUNTS : "owns clinic accounts"
    CLINICS ||--o{ RESERVATIONS : "owns reservations"
    CLINICS ||--o{ CLINIC_NOTIFICATIONS : "receives notifications"
    CLINICS ||--o| CLINIC_RESERVATION_COUNTERS : "numbers reservations"
    ACCOUNTS ||--o{ SESSIONS : "has sessions"
    ACCOUNTS ||--o| ADMIN_TOTP_CREDENTIALS : "has admin TOTP credential"
    ACCOUNTS ||--o| HOSPITAL_TOTP_CREDENTIALS : "has hospital staff TOTP credential"
    ACCOUNTS o|--o{ RESERVATIONS : "created by"
    RESERVATIONS ||--o{ RESERVATION_EVENTS : "has history"
    RESERVATIONS ||--o{ CLINIC_NOTIFICATIONS : "notifies about"
    RESERVATION_EVENTS ||--o| CLINIC_NOTIFICATIONS : "creates"
    RESERVATION_EVENTS ||--o| PRINT_JOBS : "queues clinic reschedule"
    ACCOUNTS o|--o{ RESERVATION_EVENTS : "changed by"
    ACCOUNTS ||--o{ RESERVATION_SLOTS : "configures"
```

## 図の読み方・制約

- `ACCOUNTS.clinic_id` は医院ロールで必須、病院事務・adminではNULL。これはSQLのCHECK制約で表現する。
- 予約番号は全体一意ではなく、医院内で一意（`UNIQUE (clinic_id, reservation_number)`）。
- 予約履歴は予約と医院の複合外部キーで結び、履歴の医院IDが予約の医院IDと一致することをDBでも保証する。
- 予約履歴の変更前後JSONに患者情報が入る可能性がある。予約本体と同等のアクセス制御・保存期間・バックアップ保護を適用する。
- `calendar_exceptions` は患者情報を含まない病院休診日一覧。RLS付きで読み取りを許可し、登録・解除は管理者ロールのトランザクションに限定する。
- `admin_totp_credentials` は管理者アカウントごとに0件または1件のTOTP認証情報を持つ。秘密鍵は暗号化して保存し、復号鍵はAzure Key Vaultで管理する。アプリDBロールに登録・削除権限は与えず、アカウントIDで行を分離する。
- `hospital_totp_credentials` は病院事務アカウントごとに0件または1件のTOTP認証情報を持つ。秘密鍵は暗号化して保存し、復号鍵は管理者用と分けてAzure Key Vaultの`hospital-totp-encryption-key`で管理する。アプリDBロールに登録・削除権限は与えず、アカウントIDで行を分離する。
- `last_accepted_counter` は受理済みTOTPコードの時間カウンター。条件付きUPDATEで同じコードの再利用を防ぐ。
- `reservation_slots` は日付・時刻・紹介区分ごとの定員と予約数を管理する。医院をまたぐ共通枠で、予約時の条件付きUPDATEにより定員超過を防ぐ。病院事務だけが定員を設定し、医院は残数のある枠だけを参照する。
- `print_jobs` は医院起因の日時変更イベントを永続キューに登録する。印刷端末との連携・再試行処理は別途実装する。
- 実DBへ適用する前に、PostgreSQLでマイグレーションを実行し、外部キー、制約、削除動作を検証する。

保存期間、履歴の患者情報の最小化、取消後の保持方法は未決定。病院・運営責任者の確認後に決める。
