import { z } from "zod";

export const consignorSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(200),
  phone: z.string().trim().max(60).default(""),
  email: z.string().trim().max(200).default(""),
  address: z.string().trim().max(500).default(""),
  notes: z.string().trim().max(2000).default(""),
});
