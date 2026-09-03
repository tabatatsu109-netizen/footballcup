/* ================================================================
   Firebase 接続設定
   ----------------------------------------------------------------
   Firebase コンソール → プロジェクトの設定 → マイアプリ（ウェブ）
   に表示される firebaseConfig の値をそのまま貼り付けてください。
   手順は SETUP.md を参照。

   この設定値は公開されても問題ありません（Firebase の設計上、
   ウェブ用設定は公開前提）。データの保護は database.rules.json の
   セキュリティルールと管理者ログインで行います。

   すべて空のままだと「ローカルモード」で動作します
   （管理画面はこの端末のブラウザ内にだけ保存、公開ページは
   キャッシュ済みデータのみ表示）。
   ================================================================ */

window.FIREBASE_CONFIG = {
  apiKey:            "",
  authDomain:        "",
  databaseURL:       "",   // 例: https://xxxx-default-rtdb.asia-southeast1.firebasedatabase.app
  projectId:         "",
  storageBucket:     "",
  messagingSenderId: "",
  appId:             ""
};

/* 最初の大会のID（英数字とハイフンのみ）。
   2回目以降の大会は管理画面の「設定 → 大会の切替」から作成でき、
   このファイルを編集する必要はありません。 */
window.TOURNAMENT_ID = "default";
