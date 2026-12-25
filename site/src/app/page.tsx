import { MotionProvider } from "@/components/MotionProvider";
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
    <MotionProvider>
      <div className="min-h-screen bg-white text-[#111113] antialiased selection:bg-[#FF6B3D]/15 selection:text-[#111113]">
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
    </MotionProvider>
  );
}
