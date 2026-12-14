import type { Metadata } from 'next'

// Offentlig privatlivspolitik. Ingen login, ingen API-kald, ingen cookies, ingen data fra dashboardet.
// Kontaktadressen læses fra miljøvariablen PRIVACY_CONTACT_EMAIL (hvis den er sat) – der opfindes ingen adresse.
export const dynamic = 'force-dynamic'
export const metadata: Metadata = {
  title: 'Privatlivspolitik – Hounisens SEO-dashboard',
  description: 'Sådan tilgår, bruger, opbevarer og deler Hounisens interne SEO-dashboard data fra Google Search Console.',
  robots: { index: false, follow: false },
}

const H2 = 'text-base font-semibold text-gray-900 mt-8 mb-2'
const UL = 'list-disc pl-5 space-y-1'

export default function PrivacyPage() {
  const raw = (process.env.PRIVACY_CONTACT_EMAIL || '').trim()
  const email = /^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+$/.test(raw) ? raw : ''
  return (
    <main className="min-h-screen" style={{ background: '#f0f2f5', fontFamily: 'Inter, sans-serif' }}>
      <article className="max-w-3xl mx-auto px-5 py-10 text-sm leading-relaxed text-gray-700">
        <p className="text-xs text-gray-400"><a href="/" className="hover:underline">← Til dashboardet</a></p>
        <h1 className="text-2xl font-bold text-gray-900 mt-3">Privatlivspolitik</h1>
        <p className="text-gray-500 mt-1">Hounisens SEO-dashboard · Senest opdateret 14. december 2026</p>

        <h2 className={H2}>Hvad er dashboardet?</h2>
        <p>Dashboardet er et internt værktøj til SEO-arbejdet for hounisen.com. Det bruges af en lille, udvalgt kreds af personer og er ikke et tilbud til offentligheden. Siden her er offentlig, men dashboardets funktioner og interne API&apos;er er ikke åbne for besøgende.</p>

        <h2 className={H2}>Hvilke data hentes fra Google?</h2>
        <p>Når en bruger vælger «Forbind med Google», beder dashboardet om følgende adgang til brugerens Google-konto:</p>
        <ul className={UL}>
          <li><b>Google Search Console, kun læseadgang</b> (<code>webmasters.readonly</code>): søgeresultatdata for hounisen.com – klik, visninger, CTR, gennemsnitlig placering og de søgeforespørgsler, en given side vises for. Det er samlede søgedata om webstedet, ikke oplysninger om enkeltbesøgende. Dashboardet kan ikke ændre noget i Search Console.</li>
          <li><b>Kontoens e-mailadresse</b> (<code>openid</code>, <code>email</code>): bruges alene til at kontrollere, at kontoen står på dashboardets liste over tilladte konti.</li>
        </ul>
        <p className="mt-2">Dashboardet læser ikke Gmail, Drive, kalender, kontakter eller andre Google-data. Der hentes kun data for den side, brugeren vælger at analysere, og kun for hounisen.com.</p>

        <h2 className={H2}>Hvad bruges dataene til?</h2>
        <p>Udelukkende til at vise en side&apos;s udvikling i Google (fx klik og visninger i en periode sammenlignet med den foregående) og som grundlag for forslag til forbedringer af sidens tekst. Dataene bruges ikke til annoncering, profilering eller salg.</p>

        <h2 className={H2}>Hvordan opbevares dataene?</h2>
        <ul className={UL}>
          <li><b>Adgangsnøgle (refresh-token):</b> gemmes krypteret i en sikker cookie (<code>gsc_session</code>, HttpOnly) i brugerens egen browser i op til 30 dage eller til forbindelsen afbrydes. Den er ikke tilgængelig for sidens JavaScript og gemmes ikke i en database. En kortvarig cookie (<code>gsc_oauth_state</code>, 10 minutter) bruges under selve login-forløbet.</li>
          <li><b>Search Console-data:</b> hentes ved hver analyse via dashboardets server og vises i browseren. Serveren gemmer ikke dataene i en database; en kopi kan ligge i serverens hukommelse i op til 30 minutter for at undgå gentagne kald, og forsvinder derefter eller ved genstart. Dashboardets kode skriver ikke Search Console-data til logfiler.</li>
          <li><b>I browseren:</b> når brugeren selv gemmer en godkendt version i historikken, gemmes et sammendrag af GSC-tallene for siden (klik, visninger, placering og udvalgte søgeord) i browserens lokale lagring til senere før/efter-sammenligning. De ligger kun i den pågældende browser, ikke på serveren, og slettes ved at slette versionen i historikken eller rydde browserdata.</li>
        </ul>

        <h2 className={H2}>Deles dataene med andre?</h2>
        <p>Dataene sælges ikke og bruges ikke til reklamer. Følgende tekniske leverandører modtager data som led i at få værktøjet til at virke:</p>
        <ul className={UL}>
          <li><b>Anthropic (Claude, AI):</b> når der laves forslag til en side, sendes sidens tekst sammen med et sammendrag af GSC-tallene for siden (klik, visninger, CTR, placering og de vigtigste søgeforespørgsler) til Anthropics API, så forslagene kan tage højde for udviklingen. Svaret bruges kun til at vise forslag i dashboardet.</li>
          <li><b>Ahrefs:</b> det valgte søgeord sendes for at hente søgeresultatet. Der sendes ikke GSC-tal.</li>
          <li><b>Firecrawl:</b> sidens URL sendes for at hente den offentlige tekst. Der sendes ikke GSC-data.</li>
          <li><b>Vercel:</b> dashboardet er hostet hos Vercel, som derfor teknisk håndterer trafikken til og fra dashboardet.</li>
        </ul>
        <p className="mt-2">Ud over ovenstående videregives Google-data ikke til tredjeparter, medmindre loven kræver det.</p>

        <h2 className={H2}>Googles Limited Use-krav</h2>
        <p>Dashboardets brug og overførsel af oplysninger, der er modtaget fra Google-API&apos;er, overholder <a className="text-blue-600 underline" href="https://developers.google.com/terms/api-services-user-data-policy" rel="noopener noreferrer" target="_blank">Google API Services User Data Policy</a>, herunder kravene om begrænset brug (Limited Use). Dataene bruges kun til de funktioner, der er beskrevet her, og ikke til at udvikle eller træne generelle AI-/maskinlæringsmodeller.</p>

        <h2 className={H2}>Dine valg</h2>
        <ul className={UL}>
          <li><b>Afbryd forbindelsen:</b> klik «Afbryd forbindelsen» under <i>Indstillinger og datakilder</i> i dashboardet. Cookien slettes, og adgangen tilbagekaldes hos Google.</li>
          <li><b>Træk adgangen tilbage hos Google:</b> på <a className="text-blue-600 underline" href="https://myaccount.google.com/permissions" rel="noopener noreferrer" target="_blank">myaccount.google.com/permissions</a>.</li>
          <li><b>Slet lokale data:</b> ryd browserens data for dashboardets adresse.</li>
        </ul>

        <h2 className={H2}>Kontakt</h2>
        <p>
          Spørgsmål om denne politik eller om dataene kan rettes til Hounisen
          {email ? <> på <a className="text-blue-600 underline" href={'mailto:' + email}>{email}</a></> : <> via <a className="text-blue-600 underline" href="https://www.hounisen.com/" rel="noopener noreferrer" target="_blank">hounisen.com</a></>}.
        </p>
      </article>
    </main>
  )
}
