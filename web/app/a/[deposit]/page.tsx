import { StrKey } from "@stellar/stellar-sdk";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AddressPage } from "@/components/AddressPage";
import { Footer } from "@/components/Footer";
import { Masthead } from "@/components/Masthead";

export const metadata: Metadata = { title: "A letterbox address" };

export default async function Address({ params }: { params: Promise<{ deposit: string }> }) {
  const { deposit } = await params;
  if (!StrKey.isValidEd25519PublicKey(deposit)) notFound();
  return (
    <>
      <Masthead />
      <main className="page">
        <AddressPage deposit={deposit} />
      </main>
      <Footer compact />
    </>
  );
}
