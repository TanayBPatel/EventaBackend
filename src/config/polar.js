import { Polar } from "@polar-sh/sdk";
import dotenv from "dotenv";
dotenv.config();

export const polar = new Polar({
  accessToken: process.env.POLAR_ACCESS_TOKEN,
  server: "sandbox", 
});