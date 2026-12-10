import { betterAuth } from "better-auth";
import { polar, checkout, webhooks } from "@polar-sh/better-auth";
import { Polar } from "@polar-sh/sdk";
import { pool } from "./database.js";
import { hashPassword, verifyPassword } from "../utils/passwordHash.js";
import { config } from "./env.js";

const polarClient = new Polar({
  accessToken: process.env.POLAR_ACCESS_TOKEN,
  server: "sandbox",
});

// Polar is optional for local development. Without POLAR_ACCESS_TOKEN the
// plugin would try to create a Polar customer on every sign-up and fail it.
export const polarEnabled = Boolean(process.env.POLAR_ACCESS_TOKEN);
if (!polarEnabled) {
  console.warn(
    "[auth] POLAR_ACCESS_TOKEN is not set: Polar customer sync and checkout are disabled."
  );
}

// Secrets, base URL, origins and cookie flags come from src/config/env.js,
// which fails fast in production when BETTER_AUTH_SECRET is missing/placeholder.
const cookieAttributes = {
  secure: config.cookies.secure,
  sameSite: config.cookies.sameSite,
  httpOnly: true,
  path: "/",
};

export const auth = betterAuth({
  secret: config.betterAuth.secret,
  baseURL: config.betterAuth.baseURL,
  database: pool,
  user: {
    modelName: "users",
    fields: {
      emailVerified: "email_verified",
      createdAt: "created_at",
      updatedAt: "updated_at",
      polarCustomerId: "polar_customer_id",
    },
    additionalFields: {
        role: {
            type: "string",
            defaultValue: "USER",
        },
        phone: {
            type: "string",
            required: false,
        },
        city: {
            type: "string",
            required: false,
        },
    }
  },
  databaseHooks: {
    user: {
      create: {
        after: async (user) => {
          if (!polarEnabled) return user;
          try {
            const customer = await polarClient.customers.getExternal({
              externalId: user.id,
            });
            if (customer?.id) {
              await pool.query(
                'UPDATE users SET polar_customer_id = $1 WHERE id = $2',
                [customer.id, user.id]
              );
              return { ...user, polarCustomerId: customer.id };
            }
          } catch (e) {
            console.error('Polar customer sync failed', e);
          }
          return user;
        },
      },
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
    fields: {
      userId: "user_id",
      expiresAt: "expires_at",
      ipAddress: "ip_address",
      userAgent: "user_agent",
      createdAt: "created_at",
      updatedAt: "updated_at",
    },
  },
  emailAndPassword: {
    enabled: true,
    // better-auth only reads custom hashing from `emailAndPassword.password`.
    // Accept both scrypt (better-auth sign-up) and bcrypt (seed scripts,
    // legacy register) hashes so seeded demo accounts can sign in.
    password: { hash: hashPassword, verify: verifyPassword },
  },
  advanced: {
    database: {
      generateId: "uuid"
    },
    // Secure cookies (and the "__Secure-" name prefix) follow COOKIE_SECURE,
    // which defaults to true in production and false in local dev.
    useSecureCookies: config.cookies.secure,
    defaultCookieAttributes: cookieAttributes,
  },
  plugins: polarEnabled
    ? [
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
      ]
    : [],
  // Same allow-list as Express CORS and Socket.io: FRONTEND_URL + TRUSTED_ORIGINS
  // (+ localhost:5173 dev origins outside production). baseURL is trusted implicitly.
  trustedOrigins: config.cors.origins,
});
