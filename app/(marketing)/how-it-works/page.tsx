import Link from "next/link";
import type { Metadata } from "next";
import { TAGLINE } from "@/lib/site";
import { PhoneCollected, PhoneHandOver, TabletReturned, TabletShiftHandover } from "../screens";
import { Arrow, Check } from "../site-ui";

export const metadata: Metadata = {
  title: "How it works",
  description: "See how healthcare staff scan, collect and return shared equipment on a phone or shared tablet.",
};

const journeys = [
  {
    n: "1",
    id: "collect",
    title: "Collect",
    text: "Scan the QR label with a phone camera, or pick the item on an enrolled shared tablet. Sign in with your Employee ID and PIN and tap Collect.",
    points: ["The confirmation shows the item and when it is due back.", "The manager’s board updates to show who has it."],
    screen: <PhoneCollected />,
  },
  {
    n: "2",
    id: "return",
    title: "Return",
    text: "Scan the label again, or select the item you are holding on the shared tablet, then tap Return.",
    points: ["AssetTap records the return in the item’s history and shows it as available.", "Spotted a problem? You can report a fault from the same screen."],
    screen: <TabletReturned item="Ward radio 03" returned="2:58 pm" />,
  },
  {
    n: "3",
    id: "hand-over",
    title: "Hand over to a colleague",
    text: "Passing a radio to the next person? The current holder offers the item, the colleague signs in and accepts, and AssetTap updates who holds it.",
    points: ["Nothing changes hands until the colleague accepts.", "The item’s history shows both people and the time."],
    screen: <PhoneHandOver />,
  },
  {
    n: "4",
    id: "shift-handover",
    title: "Shift handover",
    text: "Where your facility uses it, outgoing and incoming staff each confirm their side on the shared tablet and leave a handover note.",
    points: ["Equipment transfers are individually confirmed.", "Managers can see which handovers are still waiting."],
    screen: <TabletShiftHandover />,
  },
] as const;

export default function Page() {
  return (
    <>
      <section className="page-hero" id="how-it-works" aria-labelledby="workflow-title">
        <div className="wrap how-hero">
          <div>
          <p className="eyebrow">How it works</p>
          <h1 id="workflow-title" className="page-title tagline">{TAGLINE.split(". ").map((word, index, all) => <span key={word}>{index === all.length - 1 ? word : `${word}.`}{" "}</span>)}</h1>
          <p className="lead">Use a phone camera or the shared ward tablet. There’s no app for staff to install, and no staff accounts to manage. People sign in with their own Employee ID and PIN.</p>
          </div>
          <div className="how-art" aria-hidden="true">
            <PhoneCollected />
            <TabletReturned />
          </div>
        </div>
      </section>

      <section className="journeys" aria-label="What staff do">
        <div className="wrap">
          <ol role="list">
            {journeys.map((journey) => (
              <li className="journey" key={journey.id} id={journey.id}>
                <div className="journey-copy">
                  <span className="journey-n" aria-hidden="true">{journey.n}</span>
                  <h2>{journey.title}</h2>
                  <p>{journey.text}</p>
                  <ul role="list">
                    {journey.points.map((point) => <li key={point}><Check />{point}</li>)}
                  </ul>
                </div>
                <div className="journey-art">
                  {journey.screen}
                  <p className="fiction">Fictional example</p>
                </div>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section className="next-steps" aria-labelledby="next-title">
        <div className="wrap next-grid">
          <div>
            <h2 id="next-title">Ready to see it with <em>your equipment?</em></h2>
            <p>Managers set it up in an afternoon: register the equipment, print the QR labels and give staff their sign-in details.</p>
          </div>
          <div className="next-actions">
            <Link className="button" href="/for-managers">See what managers can see<Arrow /></Link>
            <Link className="text-link" href="/contact">Ask for a demo</Link>
            <Link className="text-link" href="/help/getting-started">Read the setup guide</Link>
            <Link className="text-link" href="/login">Manager log in</Link>
          </div>
        </div>
      </section>
    </>
  );
}
