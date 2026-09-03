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

/* 大会ID。1つの Firebase プロジェクトで複数大会を扱うときに変える。
   英数字とハイフンのみ（例: "2026-autumn-cup"）。 */
window.TOURNAMENT_ID = "default";
