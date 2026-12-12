"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import type { PublicSummary } from "@/lib/workquiz/store";

const STEPS = [
  {
    num: "01",
    title: "Topic Drops",
    desc: "The organiser chooses a topic and pairs up the contenders.",
  },
  {
    num: "02",
    title: "Head-to-Head",
    desc: "Each winner advances to the next round. One loss and you’re out.",
  },
  {
    num: "03",
    title: "Office Votes",
    desc: "Choose your name and vote once in each matchup. No sign-up needed.",
  },
  {
    num: "04",
    title: "Champion Crowned",
    desc: "One survivor emerges. Glory is eternal. Rematches are inevitable.",
  },
];

const tournamentDateFormatter = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "America/Toronto",
});

function formatTournamentDate(value: string) {
  return tournamentDateFormatter.format(new Date(value));
}

type LandingPageClientProps = {
  initialIsLive: boolean;
  initialTitle: string | null;
  pastTopics: PublicSummary[];
};

export default function LandingPageClient({
  initialIsLive,
  initialTitle,
  pastTopics,
}: LandingPageClientProps) {
  const [isLive, setIsLive] = useState(initialIsLive);
  const [title, setTitle] = useState(initialTitle);

  useEffect(() => {
    let pending = false;
    const controller = new AbortController();
    async function check() {
      if (pending) return;
      pending = true;
      try {
        const response = await fetch("/api/status?live=1", { cache: "no-store", signal: controller.signal });
        if (!response.ok) return;
        const data = (await response.json()) as { live: boolean; title: string | null };
        setTitle(data.title);
        setIsLive(Boolean(data.live));
      } catch {
        // Keep the last confirmed state through a network interruption.
      } finally {
        pending = false;
      }
    }

    // Hidden tabs skip polling entirely; we re-check the moment the user
    // returns so the banner never looks stale.
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void check();
      }
    }, 60000);

    const onVisible = () => {
      if (document.visibilityState === "visible") {
        void check();
      }
    };

    document.addEventListener("visibilitychange", onVisible);

    return () => {
      controller.abort();
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  useEffect(() => {
    const els = document.querySelectorAll<HTMLElement>(".reveal");
    const io = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add("in");
            io.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.1 },
    );

    els.forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, []);

  const destination = title ? "/voting" : pastTopics.length ? "#past" : "#how";
  const action = isLive ? "Cast your vote →" : title ? "View tournament →" : pastTopics.length ? "Explore past winners ↓" : "How to play ↓";

  return (
    <main>

        <div className={`live-strip ${isLive ? "live-strip--on" : "live-strip--off"}`}>
          <span className="live-strip__dot" />
          {isLive ? (
            <>
              <span>{title} · Voting is open</span>
              <Link href="/voting" className="live-strip__link">
                join the vote →
              </Link>
            </>
          ) : (
            title ? <span>{title} · Voting is closed</span> : "Between tournaments · Check back soon"
          )}
        </div>

      <section className="lp-hero shell">
        <div className="lp-hero__copy">
          <span className="eyebrow">Office tournaments</span>
          <h1 className="lp-hero__h1">
            Bored
            <br />
            <span className="lp-hero__accent">@Work.</span>
          </h1>
          <p className="lp-hero__sub">
            Settle an office debate, one matchup at a time. Pick your favourites and see who takes the title.
          </p>
          <div className="lp-hero__cta">
            <Link
              href={destination}
              className="primary-button lp-cta-main"
            >
              {action}
            </Link>
            {destination !== "#how" && <a href="#how" className="pill">
              How it works ↓
            </a>}
          </div>
        </div>

        <div className="panel lp-bracket-card">
          <span className="eyebrow">Sample bracket</span>
          <p className="lp-bracket-card__topic">Best ’90s movie</p>
          <div className="lp-bracket">
            <div className="lp-bracket__col">
              <p className="lp-bracket__label">Semis</p>
              <div className="lp-bracket__match">
                <div className="lp-bracket__opt lp-bracket__opt--win">The Matrix</div>
                <div className="lp-bracket__opt lp-bracket__opt--lose">Home Alone</div>
              </div>
              <div className="lp-bracket__match" style={{ marginTop: 10 }}>
                <div className="lp-bracket__opt lp-bracket__opt--lose">Titanic</div>
                <div className="lp-bracket__opt lp-bracket__opt--win">Jurassic Park</div>
              </div>
            </div>
            <div className="lp-bracket__arrow">›</div>
            <div className="lp-bracket__col">
              <p className="lp-bracket__label">Final</p>
              <div className="lp-bracket__match" style={{ marginTop: 28 }}>
                <div className="lp-bracket__opt lp-bracket__opt--win">The Matrix</div>
                <div className="lp-bracket__opt lp-bracket__opt--lose">Jurassic Park</div>
              </div>
            </div>
            <div className="lp-bracket__arrow">›</div>
            <div className="lp-bracket__col">
              <p className="lp-bracket__label">Champion</p>
              <div className="lp-bracket__match" style={{ marginTop: 28 }}>
                <div className="lp-bracket__opt lp-bracket__opt--champ">The Matrix</div>
              </div>
            </div>
          </div>
        </div>
      </section>

      <div className="lp-ticker" aria-hidden>
        <div className="lp-ticker__track">
          {[
            "Head to Head",
            "Single Elimination",
            "Random Topics",
            "Office-wide Voting",
            "One Champion",
            "No Spreadsheets",
            "Head to Head",
            "Single Elimination",
            "Random Topics",
            "Office-wide Voting",
            "One Champion",
            "No Spreadsheets",
          ].map((item, index) => (
            <span key={`${item}-${index}`} className="lp-ticker__item">
              <span className="lp-ticker__dot" />
              {item}
            </span>
          ))}
        </div>
      </div>

      <section id="how" className="lp-how shell">
        <div className="reveal">
          <span className="eyebrow">How It Works</span>
          <h2 className="lp-section-h2">
            Four steps to crowning
            <br />
            an office legend.
          </h2>
        </div>
        <div className="lp-steps">
          {STEPS.map((step, index) => (
            <div
              key={step.num}
              className="panel lp-step reveal"
              style={{ transitionDelay: `${index * 0.1}s` }}
            >
              <span className="lp-step__num">{step.num}</span>
              <h3 className="lp-step__title">{step.title}</h3>
              <p className="muted">{step.desc}</p>
            </div>
          ))}
        </div>
      </section>

      <section id="past" className="lp-past shell">
        <div className="reveal">
          <span className="eyebrow">Past Tournaments</span>
          <h2 className="lp-section-h2">
            The debates that
            <br />
            shook the office.
          </h2>
        </div>
        <div className="lp-past-grid">
          {pastTopics.length ? (
            pastTopics.map((topic, index) => (
              <Link
                key={topic.id}
                href={`/past/${encodeURIComponent(topic.id)}`}
                className="panel lp-topic-card reveal"
                style={{ transitionDelay: `${index * 0.08}s` }}
              >
                <span className="eyebrow lp-topic-card__eyebrow">
                  {formatTournamentDate(topic.tournamentDate)}
                </span>
                <p className="lp-topic-card__topic">{topic.title}</p>
                <p className="eyebrow lp-topic-card__champion-label">Champion</p>
                <p className="lp-topic-card__winner">🏆 {topic.winnerName}</p>
                <div className="lp-topic-card__tags">
                  {topic.entrantNames.map((contender, seed) => (
                    <span
                      key={seed}
                      className={`lp-topic-card__tag ${
                        contender === topic.winnerName ? "lp-topic-card__tag--win" : ""
                      }`}
                    >
                      {contender}
                    </span>
                  ))}
                </div>
              </Link>
            ))
          ) : (
            <div className="panel lp-topic-card reveal">
              <span className="eyebrow">First tournament</span>
              <p className="lp-topic-card__topic">Who will win?</p>
              <p className="muted">The first champion will appear here after the final vote.</p>
            </div>
          )}
        </div>
      </section>

      {title && <section className="lp-cta-section shell reveal">
        <div className="panel lp-cta-panel">
          <span className="eyebrow">Ready?</span>
          <h2 className="lp-cta-panel__h2">{title}</h2>
          <p className="muted lp-cta-panel__sub">{isLive ? "Pick your favourites before voting closes." : "See the latest results."}</p>
          <div className="lp-cta-panel__actions">
            <Link href="/voting" className="primary-button">
              {action}
            </Link>
          </div>
        </div>
      </section>}

      <footer className="lp-footer shell">
        <span className="muted">© {new Date().getFullYear()} Bored@Work</span>
        <div className="lp-footer__links">
          <Link href="/voting" className="muted lp-footer__link">
            Player link
          </Link>
          <Link href="/admin" className="muted lp-footer__link">
            Admin
          </Link>
        </div>
      </footer>
    </main>
  );
}
