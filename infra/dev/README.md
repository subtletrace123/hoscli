# Azure開発環境テンプレート

`main.bicep`は架空データのみを使う開発環境の土台です。Azureへのデプロイはまだ実行していません。

管理者の二要素認証初期設定は[管理者TOTP初期設定](../../docs/admin-totp-setup.md)を参照してください。

App Serviceのヘルスチェック先は`/healthz`で、プロセスの生存を確認します。DBの準備状態は`GET /readyz`で別に確認でき、DB未設定・接続失敗時は詳細を含めず503を返します。readiness確認は1秒間キャッシュし、同時要求は1回のDB確認を共有します。DB障害でApp Serviceがインスタンスを再起動し続けないよう、livenessとreadinessを分けています。アプリは`npm start`で起動します。

医院ログインは`POST /api/clinic/login`です。`DATABASE_URL`がない場合は503を返します。ログイン失敗状態と監査イベントの保存にはマイグレーション`0002_auth_state.sql`が必要です。DB管理者ではなく最小権限のアプリ用DBユーザーを使ってください。このエンドポイントと開発用設定だけでは実患者情報を扱う実証の開始条件を満たしません。

医院予約APIは`GET /api/clinic/reservations?limit=50&offset=0`で自院予約一覧、`POST /api/clinic/reservations`で予約作成、`GET /api/clinic/reservations/{id}`で個別取得、`PATCH /api/clinic/reservations/{id}`で状態変更を行います。一覧は1ページ最大100件です。全操作に有効な医院セッションが必要で、医院IDはセッションから決定します。POST/PATCHは同一オリジンからの要求だけを受け付け、予約本文の医院IDなど許可されていない項目はDBへ渡しません。他院または存在しない予約IDは同じ404として返します。

App Serviceのシステム割り当てマネージドIDには、Key Vaultの`Key Vault Secrets User`ロールだけを割り当てます。`DATABASE_URL`は`postgres-app-database-url`シークレットへのKey Vault参照で渡します。開発者はアプリ用DBロールを作成し、その接続URLをKey Vaultへ登録してください。PostgreSQLはプライベートネットワーク内なので、ロール作成・接続確認はVNet経由で実行する必要があります。シークレットが未登録または参照未解決なら、ログインルートは503になります。

病院事務ログインには`hospital-totp-encryption-key`シークレットが必要です。32バイトのランダムキーを登録し、App Serviceの`HOSPITAL_TOTP_ENCRYPTION_KEY`参照が解決されるまで病院事務ログインは拒否されます。登録手順は[病院事務TOTP初期設定](../../docs/hospital-totp-setup.md)を参照してください。

Key Vaultのファイアウォールは開発者IPとApp Service統合サブネットからのアクセスだけを許可します。Key Vault参照の読み取りには、App ServiceのVNet統合とサブネット上の`Microsoft.KeyVault`サービスエンドポイントを使います。Bicepのデプロイには、システム割り当てIDへのRBACロール割り当てを作成できる権限も必要です。[App ServiceのKey Vault参照](https://learn.microsoft.com/en-us/azure/app-service/app-service-key-vault-references)と[Key Vaultネットワーク規則](https://learn.microsoft.com/en-us/azure/key-vault/general/overview-vnet-service-endpoints)を参照してください。

DBマイグレーションはアプリ用DBユーザーと権限を分けて実行します。`npm run db:migrate`は`DATABASE_MIGRATION_URL`が設定されている場合にそちらを優先し、未設定ならローカル開発用に`DATABASE_URL`へフォールバックします。昇格権限のURLはApp Serviceの設定や`DATABASE_URL`には登録せず、VNet内の一時的なマイグレーション実行環境だけに渡してください。

マイグレーションの前にDB管理者で`hoscli_app`を`NOLOGIN`ロールとして作成し、アプリ用ログインロールにそのロールを付与してください。`0003_runtime_role_privileges.sql`はアプリが使うテーブルと列に必要な参照・追加・更新権限だけを付与し、削除・テーブル作成権限は付与しません。医院アカウントの作成・停止など運用管理用の操作はこのロールの範囲外です。

`0004_clinic_row_level_security.sql`は予約と医院別採番カウンターにRLSを強制し、`0005_reservation_event_row_level_security.sql`は予約履歴にも同じ医院単位の書き込み制限を適用します。履歴テーブルに対するアプリ用DBロールの権限はINSERTのみです。予約リポジトリは各操作をトランザクションで囲み、検証済みセッションの医院IDを`SET LOCAL`相当で渡します。医院IDが未設定ならRLSは行を返さず、別医院IDへの書き込みも拒否します。病院事務向けに全医院の予約を扱う機能を追加する場合は、別ロールと明示的なRLSポリシーを設計してください。

## 作成するもの

- Linux App Service。HTTPSのみ、TLS 1.2以上、FTPS無効。WebサイトとSCMへのアクセスは指定した開発者IPに限定します。
- App ServiceのVNet統合用サブネットと、PostgreSQL用の委任サブネット。
- パブリックアクセスを無効にしたAzure Database for PostgreSQL Flexible Serverと`hoscli_dev`データベース。
- PostgreSQLのプライベートDNSゾーン。
- RBACと開発者IP制限を設定したKey Vault。DB管理者パスワードはKey Vaultに保存します。

Web AppのマネージドIDには、PostgreSQL管理者パスワードを読める権限を付けていません。アプリ接続を実装する前に、DB管理者とは別の最小権限ユーザーを作り、その資格情報だけをアプリへ渡す設計を追加してください。

## デプロイ前に決めること

- Azureサブスクリプションとリソースグループ
- 配置リージョンと、PostgreSQL SKUの提供状況・料金
- 全Azureで一意なWeb App名、PostgreSQLサーバー名、Key Vault名
- 開発者の現在のIPv4アドレス（`/32`）
- PostgreSQL管理者パスワードの安全な受け渡し方法

App ServiceのVNet統合はBasic以上のプランが必要です。このテンプレートの既定値はB1とPostgreSQL `Standard_B1ms`ですが、デプロイ後は利用を止めてもリソースを削除するまで料金が発生します。リージョンと契約条件を確かめてから実行してください。[App Service VNet統合の要件](https://learn.microsoft.com/en-us/azure/app-service/overview-vnet-integration)

Node.js 24は現在のApp Service Linuxランタイムで利用できます。テンプレートはランタイムを`NODE|24-lts`にしています。[App ServiceのNode.js設定](https://learn.microsoft.com/en-us/azure/app-service/configure-language-nodejs)

PostgreSQLはVNet内だけで公開し、App ServiceからVNet経由で接続します。開発PCからDBへ直接接続するにはVPN等が別途必要です。DBマイグレーションを動かすデプロイ手順は、アプリのAzure接続実装と一緒に追加してください。[PostgreSQL Flexible Serverのプライベートネットワーク](https://learn.microsoft.com/en-us/azure/postgresql/network/concepts-networking-private)

## アプリケーションログ

テンプレートは30日保持のLog Analyticsワークスペースと、そこへ接続したApplication Insightsを作成します。App ServiceにはApplication Insightsの接続文字列を環境変数として設定し、アプリの構造化エラーログをAzure Monitorへ送ります。接続文字列は送信先識別子であり、アプリの認証情報は含めません。

ログ閲覧はAzure RBACで必要な担当者に限定してください。ワークスペースはリソース単位の権限でログへアクセスする設定です。開発環境で実患者情報を扱わず、ログにも患者名、予約本文、認証情報を出さないでください。自動HTTP・PostgreSQL計測は停止し、既存の安全なエラーログだけを送信します。

保持期間と取り込み量に応じてAzure料金が発生します。30日は開発時の初期値であり、本番の保存期間は運用・法務要件に基づいて別途決めてください。

## 検証

Microsoft Bicep CLIでコンパイルとlintを実行できます。

```powershell
bicep build infra/dev/main.bicep
bicep lint infra/dev/main.bicep
```

`what-if`と実デプロイは、このブランチでは実行していません。特に実患者情報を開発環境へ投入しないでください。
