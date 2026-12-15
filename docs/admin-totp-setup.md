# 管理者TOTPの初期設定

管理者ログインはパスワードと6桁のTOTPコードを要求します。TOTPは30秒ごとに更新され、前後1ステップまでの時計ずれを許容します。受理した時間カウンターはアカウント単位で保存し、同じコードの再利用を拒否します。

秘密鍵は管理者アカウントごとにランダム生成し、AES-256-GCMで暗号化して`admin_totp_credentials`へ保存します。暗号化キーはAzure Key Vaultの`admin-totp-encryption-key`に保管し、App ServiceのマネージドIDから参照します。秘密鍵、TOTPコード、暗号化キーをソースコード、Git、`.env`、ログへ保存しないでください。

## 初回設定

1. `npm.cmd run db:migrate`を、`DATABASE_MIGRATION_URL`を使うDB管理用接続で実行します。`hoscli_app`にはTOTP秘密鍵の追加権限を付与していません。
2. 32バイトのランダム値をBase64で生成し、Azure Key Vaultに`admin-totp-encryption-key`という名前のSecretとして保存します。PowerShellでは値を画面に表示せずクリップボードへ渡せます。

   ```powershell
   $adminTotpKey = [Convert]::ToBase64String([Security.Cryptography.RandomNumberGenerator]::GetBytes(32))
   Set-Clipboard -Value $adminTotpKey
   ```

   Azure PortalでSecretを登録したら、変数とクリップボードを消去します。

   ```powershell
   $adminTotpKey = $null
   Set-Clipboard -Value ""
   ```

3. App Service設定のKey Vault参照が解決されていることを確認します。未設定または未解決のままでは管理者ログインは拒否されます。
4. DB管理用接続と同じ暗号化キーを環境変数に設定し、DBへ接続できる信頼済みの運用端末から管理者のTOTPを登録します。`DATABASE_URL`ではなく、権限を限定して保管した`DATABASE_MIGRATION_URL`を使います。

   ```powershell
   node scripts/enroll-admin-totp.js <admin-login-id> --show-uri
   ```

   このコマンドは管理者アカウントを確認し、秘密鍵を暗号化してDBへ保存します。表示するBase32登録キーと`otpauth://` URIにはTOTP秘密鍵が含まれます。認証アプリの手動登録ではキーを使い、6桁・30秒・SHA1を選んでください。URIを使う場合も、認証アプリへ直ちに登録し、端末の記録・画面共有・ログに残さないでください。再登録すると以前の認証器は使えなくなります。

5. `POST /api/admin/login`へ`loginId`、`password`、認証アプリの現在の6桁コードを送信します。成功時に返る安全なセッションCookieで休診日管理APIを利用できます。

## キーの変更

Key Vaultの暗号化キーだけを交換すると、DBに保存したTOTP秘密鍵を復号できなくなり、管理者ログインが停止します。キーを変更する場合は、旧キーで全秘密鍵を復号し、新キーで再暗号化するローテーション手順を別途実施してください。

## 運用上の制限

- 秘密鍵が未登録、壊れている、または暗号化キーが使えない場合、TOTP検証は失敗しセッションを発行しません。
- TOTP失敗は既存のログイン試行制限と監査ログに記録します。
- 認証器を紛失した場合の復旧は、DB管理用接続から本人確認後に再登録します。ログインを迂回する固定コードや共有バックドアは設けません。
- Key Vaultの値とDBバックアップの両方を保護してください。DBデータだけでは秘密鍵を復元できません。
