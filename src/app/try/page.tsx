import type { Metadata } from "next";
import GuestPractice from "./GuestPractice";

export const metadata: Metadata = {
  title: "Free practice demo | StepWise",
  description: "Try guided math practice with sample questions, without an account or AI requests.",
};

export default function GuestDemoPage() {
  return <GuestPractice />;
}
