import { betterAuth } from "better-auth";
import { polar } from "@polar-sh/better-auth";
import { pool } from "./database.js";

export const auth = betterAuth({
    database: pool, // Better Auth can manage its own tables in your Postgres DB
    emailAndPassword: {
        enabled: true
    },
    plugins: [
        polar({
            accessToken: process.env.POLAR_ACCESS_TOKEN,
            organizationId: process.env.POLAR_ORGANIZATION_ID,
        }),
    ],
});