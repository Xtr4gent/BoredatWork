"use client";
export default function Retry({ reset }: { reset: () => void }) {
  return (
    <main className="bw-vote-app">
      <section className="bw-page bw-stack">
        <h1>We couldn’t load this page.</h1>
        <p>Check your connection. If you just voted, check your picks before retrying.</p>
        <button className="bw-btn bw-btn-lime" onClick={reset}>
          Try again
        </button>
      </section>
    </main>
  );
}
