import { betterAuth } from "better-auth";
import { polar, checkout, webhooks } from "@polar-sh/better-auth";
import { Polar } from "@polar-sh/sdk";
import { pool } from "./database.js";

const polarClient = new Polar({
  accessToken: process.env.POLAR_ACCESS_TOKEN,
  server: "sandbox",
});

export const auth = betterAuth({
  database: pool,
  user: {
    modelName: "users",
    fields: {
      emailVerified: "email_verified",
      createdAt: "created_at",
      updatedAt: "updated_at",
    },
  },
  account: {
    fields: {
      accountId: "account_id",
      providerId: "provider_id",
      userId: "user_id",
      accessToken: "access_token",
      refreshToken: "refresh_token",
      idToken: "id_token",
      accessTokenExpiresAt: "access_token_expires_at",
      refreshTokenExpiresAt: "refresh_token_expires_at",
      createdAt: "created_at",
      updatedAt: "updated_at",
    },
  },
  session: {
    expiresIn: 60 * 60 * 24 * 7, // 7 days
    updateAge: 60 * 60 * 24, // 1 day
    cookie: {
      name: "better-auth.session_token",
      attributes: {
        // CRITICAL for Localhost testing:
        secure: false, 
        sameSite: "lax",
        httpOnly: true,
        path: "/",
      }
    },
    fields: {
      userId: "user_id",
      expiresAt: "expires_at",
      ipAddress: "ip_address",
      userAgent: "user_agent",
      createdAt: "created_at",
      updatedAt: "updated_at",
    },
  },
  emailAndPassword: { enabled: true },
  advanced: {
    generateId: false,
    // This tells Better Auth to use cookies even if it's not a standard browser
    defaultCookieAttributes: {
      secure: false,
      sameSite: "lax",
      path: "/",
    }
  },
  plugins: [
    polar({
      client: polarClient,
      organizationId: process.env.POLAR_ORGANIZATION_ID,
      createCustomerOnSignUp: true,
      use: [
        checkout(),
        webhooks({
          secret: process.env.POLAR_WEBHOOK_SECRET,
        }),
      ],
    }),
  ],
  // Add your frontend and backend URLs here
  trustedOrigins: ["http://localhost:5001", "http://localhost:3000"],
});
