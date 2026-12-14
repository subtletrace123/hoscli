# PostgreSQL初期スキーマ ER図

この図は [`migrations/0001_initial_schema.sql`](../migrations/0001_initial_schema.sql) から [`migrations/0006_calendar_exceptions.sql`](../migrations/0006_calendar_exceptions.sql) までのPostgreSQLスキーマを表す。Azure移行を前提としたPostgreSQL案であり、旧Supabase構成図とは別の設計資料。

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

    CALENDAR_EXCEPTIONS {
        date calendar_date PK
        text exception_type
        text reason
        timestamptz created_at
    }

    CLINICS ||--o{ ACCOUNTS : "owns clinic accounts"
    CLINICS ||--o{ RESERVATIONS : "owns reservations"
    CLINICS ||--o| CLINIC_RESERVATION_COUNTERS : "numbers reservations"
    ACCOUNTS ||--o{ SESSIONS : "has sessions"
    ACCOUNTS o|--o{ RESERVATIONS : "created by"
    RESERVATIONS ||--o{ RESERVATION_EVENTS : "has history"
    ACCOUNTS o|--o{ RESERVATION_EVENTS : "changed by"
```

## 図の読み方・制約

- `ACCOUNTS.clinic_id` は医院ロールで必須、病院事務・adminではNULL。これはSQLのCHECK制約で表現する。
- 予約番号は全体一意ではなく、医院内で一意（`UNIQUE (clinic_id, reservation_number)`）。
- 予約履歴は予約と医院の複合外部キーで結び、履歴の医院IDが予約の医院IDと一致することをDBでも保証する。
- 予約履歴の変更前後JSONに患者情報が入る可能性がある。予約本体と同等のアクセス制御・保存期間・バックアップ保護を適用する。
- `calendar_exceptions` は患者情報を含まない病院休診日一覧。医院アプリにはRLS付きの読み取りだけを許可し、書き込み権限は与えない。
- 実DBへ適用する前に、PostgreSQLでマイグレーションを実行し、外部キー、制約、削除動作を検証する。

保存期間、履歴の患者情報の最小化、取消後の保持方法は未決定。病院・運営責任者の確認後に決める。
