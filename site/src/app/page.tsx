import { Navbar } from "@/components/Navbar";
import { Hero } from "@/components/Hero";
import { StackStrip } from "@/components/StackStrip";
import { BentoGrid } from "@/components/BentoGrid";
import { Comparison } from "@/components/Comparison";
import { LocalDevSuite } from "@/components/LocalDevSuite";
import { TourGallery } from "@/components/TourGallery";
import { InstallSection } from "@/components/InstallSection";
import { FaqSection } from "@/components/FaqSection";
import { CtaSection } from "@/components/CtaSection";
import { Footer } from "@/components/Footer";

export default function Home() {
  return (
    <div className="min-h-screen bg-[#FAF9F6] text-[#141413] antialiased selection:bg-[#0F766E]/15 selection:text-[#0F766E]">
      <Navbar />
      <main>
        <Hero />
        <StackStrip />
        <TourGallery />
        <BentoGrid />
        <Comparison />
        <LocalDevSuite />
        <InstallSection />
        <FaqSection />
        <CtaSection />
      </main>
      <Footer />
    </div>
  );
}
