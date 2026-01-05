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
  // ADD THIS MAPPING SECTION:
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
    fields: {
      userId: "user_id",
      expiresAt: "expires_at",
      ipAddress: "ip_address",
      userAgent: "user_agent",
    },
  },
  advanced: {
    generateId: false,
    database: {
      generateId: false,
    },
  },
  emailAndPassword: { enabled: true },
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
});
