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
          secret: process.env.POLAR_WEBHOOK_SECRET
        })
      ]
    }),
  ],
});