export default function NotFound() {
  return (
    <main className="site-wrap grid min-h-screen content-center justify-items-start gap-6 py-16">
      <a href="/" className="flex items-center gap-2.5 text-xl font-semibold text-[#111113]">
        <img src="/assets/clouddeck-192.png" alt="" width={36} height={36} className="rounded-lg" />
        CloudDeck
      </a>
      <h1 className="closing-title">404 · Page not found</h1>
      <p className="text-[#52525b]">Check the address or return to the CloudDeck homepage.</p>
      <div className="flex flex-wrap gap-3">
        <a className="pill-btn primary" href="/">Back to CloudDeck</a>
        <a className="pill-btn" href="https://github.com/dakshraman/clouddeck">GitHub</a>
      </div>
    </main>
  );
}
