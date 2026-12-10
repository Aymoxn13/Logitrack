/* ============================================================
   LogiTrack configuration
   firebase  : shared cloud database (Firestore). null = demo mode.
   cameraOnly: false = gate officers may pick/upload any photo (demo)
               true  = phone camera only (no gallery uploads)
   ============================================================ */
window.LOGI_CONFIG = {
  firebase: {
    apiKey: "AIzaSyBeGS8AxEb-KsIO1i_DY3lZRdWit6E4Fmo",
    authDomain: "logitrack-fdd5f.firebaseapp.com",
    projectId: "logitrack-fdd5f",
    storageBucket: "logitrack-fdd5f.firebasestorage.app",
    messagingSenderId: "930931676120",
    appId: "1:930931676120:web:08b852406c607756b558ad"
  },
  cameraOnly: false
};
