import "server-only";

import { cert, getApps, initializeApp, type App } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";

let adminApp: App | undefined;

function getRequiredServerEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`Missing required Firebase Admin environment variable: ${name}.`);
  }
  return value;
}

function resolveFirebaseAdminConfig() {
  const clientProjectId = getRequiredServerEnv("NEXT_PUBLIC_FIREBASE_PROJECT_ID");
  const projectId = getRequiredServerEnv("FIREBASE_PROJECT_ID");
  const clientEmail = getRequiredServerEnv("FIREBASE_CLIENT_EMAIL");
  const rawPrivateKey = process.env.FIREBASE_PRIVATE_KEY;

  if (!rawPrivateKey) {
    throw new Error("Missing required Firebase Admin environment variable: FIREBASE_PRIVATE_KEY.");
  }

  if (clientProjectId !== projectId) {
    throw new Error("Firebase client and Admin project IDs must match.");
  }

  // Handle both escaped string newlines ("\\n") and literal newlines in env variables
  const privateKey = rawPrivateKey.replace(/\\n/g, "\n");

  return {
    projectId,
    clientEmail,
    privateKey,
  };
}

export function getAdminApp(): App {
  if (adminApp) return adminApp;

  const config = resolveFirebaseAdminConfig();
  const existingApp = getApps().find((app) => app.name === "[DEFAULT]");

  const app =
    existingApp ??
    initializeApp({
      projectId: config.projectId,
      credential: cert({
        projectId: config.projectId,
        clientEmail: config.clientEmail,
        privateKey: config.privateKey,
      }),
    });

  if (app.options.projectId !== config.projectId) {
    throw new Error(
      "The existing Firebase Admin app targets a different project. Restart the server after updating environment variables."
    );
  }

  adminApp = app;
  return adminApp;
}

export function getAdminDb() {
  return getFirestore(getAdminApp());
}

export function getAdminAuth() {
  return getAuth(getAdminApp());
}
