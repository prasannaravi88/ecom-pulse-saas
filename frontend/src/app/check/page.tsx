import type { Metadata } from "next";

import { DirectionCheck } from "@/components/check/direction-check";

export const metadata: Metadata = {
  title: "D2C unit economics check — Ecom Pulse",
  description: "A directional read on margin, returns and ad efficiency from a few headline numbers.",
};

export default function CheckPage() {
  return <DirectionCheck />;
}
