// Datos del proyecto de Firebase (identifican el proyecto, no son una contraseña)
export const FIREBASE = {
  apiKey: "AIzaSyAsS4T1o7M-YJcjfgco0IDRWmKO20t8e3A",
  authDomain: "retiro-materiales.firebaseapp.com",
  projectId: "retiro-materiales",
  storageBucket: "retiro-materiales.firebasestorage.app",
  messagingSenderId: "843313672585",
  appId: "1:843313672585:web:279637e489be4c9a0eb158"
};
// El usuario "joel" entra a Firebase como joel@retiros.tubomarket.com
export const DOMINIO = "retiros.tubomarket.com";
export const SUCURSALES = ["Constituyentes", "Rawson", "Pacheco", "Boulogne Sur Mer", "197"];
// suc vacía = puede actuar en todas. Si agregás a alguien, sumalo también en las reglas de Firestore
export const USUARIOS = [
  { u: "alejandro", n: "Alejandro", suc: "" },
  { u: "santiago", n: "Santiago", suc: "" },
  { u: "carla", n: "Carla", suc: "Constituyentes" },
  { u: "nadia", n: "Nadia", suc: "Boulogne Sur Mer" },
  { u: "eugenia", n: "Eugenia", suc: "197" },
  { u: "joel", n: "Joel", suc: "Pacheco" }
];
