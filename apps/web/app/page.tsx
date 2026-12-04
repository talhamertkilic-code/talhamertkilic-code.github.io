import { Nav } from '@/components/marketing/Nav';
import { Hero } from '@/components/marketing/Hero';
import { Stakes } from '@/components/marketing/Stakes';
import { HowItWorks } from '@/components/marketing/HowItWorks';
import { Workday } from '@/components/marketing/Workday';
import { Sources } from '@/components/marketing/Sources';
import { Styles } from '@/components/marketing/Styles';
import { Trust } from '@/components/marketing/Trust';
import { Pricing } from '@/components/marketing/Pricing';
import { Faq } from '@/components/marketing/Faq';
import { Closing } from '@/components/marketing/Closing';

export default function Home() {
  return (
    <>
      <Nav />
      <main id="icerik">
        <Hero />
        <Stakes />
        <HowItWorks />
        <Workday />
        <Sources />
        <Styles />
        <Trust />
        <Pricing />
        <Faq />
      </main>
      <Closing />
    </>
  );
}
