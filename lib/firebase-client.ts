import { getApp, getApps, initializeApp } from "firebase/app";
import { getAuth } from "firebase/auth";
import { getFirestore } from "firebase/firestore";

const clientProjectId = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID;

if (!clientProjectId) {
  throw new Error("Missing required Firebase client environment variable: NEXT_PUBLIC_FIREBASE_PROJECT_ID.");
}

const firebaseConfig = {
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY,
  authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
  projectId: clientProjectId,
  storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
  appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID,
};

const existingApp = getApps().find((app) => app.name === "[DEFAULT]");

if (existingApp && existingApp.options.projectId !== clientProjectId) {
  throw new Error("The existing Firebase client app targets a different project. Restart the server after updating environment variables.");
}

export const firebaseApp = existingApp ?? initializeApp(firebaseConfig);
export const auth = getAuth(firebaseApp);
export const db = getFirestore(firebaseApp);
