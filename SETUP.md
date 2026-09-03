# セットアップ手順

このリポジトリは2つの画面で構成されています。

| ファイル | 役割 | 誰が使うか |
|---|---|---|
| `index.html` | 公開ページ（試合速報・順位表・会場案内） | 観客・保護者・チーム |
| `admin.html` | 管理画面（チーム・試合・結果入力・お知らせ） | 主催者のみ（ログイン必須） |

データは Firebase Realtime Database に保存され、公開ページはリアルタイムで更新されます。

---

## 1. GitHub Pages で公開する

1. GitHub のリポジトリページ → **Settings** → **Pages**
2. **Source** を「Deploy from a branch」、**Branch** を `main` / `(root)` にして **Save**
3. 数分後に `https://<ユーザー名>.github.io/<リポジトリ名>/` で公開ページが開きます
   - 管理画面は `https://<ユーザー名>.github.io/<リポジトリ名>/admin.html`

---

## 2. Firebase プロジェクトを作る（無料）

1. https://console.firebase.google.com/ にアクセスし、Google アカウントでログイン
2. **プロジェクトを追加** → 名前を入力（例: `footballcup`）→ Google アナリティクスは **無効** で作成
3. 左メニュー **構築 → Realtime Database** → **データベースを作成**
   - ロケーション: `asia-southeast1`（シンガポール）を推奨
   - セキュリティルール: **ロックモード** で開始（あとで差し替えます）
4. 作成後、**ルール** タブを開き、このリポジトリの `database.rules.json` の中身をそのまま貼り付けて **公開**

## 3. 管理者ログインを用意する

1. 左メニュー **構築 → Authentication** → **始める**
2. **ログイン方法** タブ → **メール / パスワード** を有効にする
3. **Users** タブ → **ユーザーを追加** → 主催者用のメールアドレスとパスワードを登録
   - 複数の主催者で共有する場合は、この1アカウントを共有すれば十分です
   - 個人ごとに分けたい場合はユーザーを追加するだけで OK（全員が同じ権限）

## 4. ウェブアプリの設定値を貼り付ける

1. プロジェクトの概要ページ → **</>（ウェブ）** アイコン → アプリのニックネームを入力 → **アプリを登録**
2. 表示される `firebaseConfig` の値を、このリポジトリの `firebase-config.js` にコピー
   ```js
   window.FIREBASE_CONFIG = {
     apiKey:            "AIza....",
     authDomain:        "footballcup-xxxx.firebaseapp.com",
     databaseURL:       "https://footballcup-xxxx-default-rtdb.asia-southeast1.firebasedatabase.app",
     projectId:         "footballcup-xxxx",
     storageBucket:     "footballcup-xxxx.appspot.com",
     messagingSenderId: "1234567890",
     appId:             "1:1234567890:web:abcdef"
   };
   ```
   - `databaseURL` が空欄で表示された場合は、Realtime Database の画面上部に表示されている URL を入力してください
3. `git push` すると GitHub Pages に反映されます

## 5. 動作確認

1. `admin.html` を開く → ログイン画面が出るので手順3のメール・パスワードでログイン
2. 設定画面で大会名などを入力して保存
3. `index.html` を別のブラウザ（またはスマホ）で開き、大会名が表示されれば成功
4. 管理画面で試合の結果を入力すると、公開ページが**再読み込みなしで**更新されます

---

## データの流れ

```
管理画面 (admin.html)
   │  ログイン済みのときだけ書き込み可
   ├─▶ tournaments/{大会ID}/admin   … 全データ（連絡先・入金状況を含む）
   └─▶ tournaments/{大会ID}/public  … 公開用に絞ったデータ
                                        （連絡先・電話・メール・入金情報は含まない）
                                            │
                                            ▼  誰でも読み取り可（書き込み不可）
                                     公開ページ (index.html)
```

- 公開ページに個人情報が渡ることはありません
- 観客が何人見ても、管理画面側の書き込み回数は変わりません
- Firebase 無料枠（Spark）: 同時接続 100、月間ダウンロード 10GB。一般的な地域大会なら十分です

## 写真について

写真は Firebase には保存しません（容量が大きいため）。
管理画面の設定で **Google フォトの共有アルバム URL** を登録すると、公開ページにリンクが表示されます。

## 画像・PDF の置き場所

GitHub Pages はリポジトリ内のファイルをそのまま配信できます。

| フォルダ | 置くもの | 管理画面での指定方法 |
|---|---|---|
| `img/` | 会場配置図、駐車場図、チームロゴ、スポンサーロゴ | `img/venue-map.png` のように相対パスで入力 |
| `docs/` | 大会要項、組み合わせ、注意事項、審判割などの PDF | `docs/youkou.pdf` のように相対パスで入力 |

ファイルを追加したら `git push` するだけで公開されます。Google Drive の共有リンクを貼っても構いません（「リンクを知っている全員が閲覧可」にしておくこと）。

## 複数の大会を運用する

`firebase-config.js` の `TOURNAMENT_ID` を大会ごとに変えると、同じ Firebase プロジェクト内でデータが分かれます。
過去大会のデータはそのまま残るので、あとからアーカイブとして表示できます。
