export default function NotFound() {
  return (
    <main className="site-wrap grid min-h-screen content-center justify-items-start gap-6 py-16">
      <a href="/" className="flex items-center gap-2 text-xl font-semibold">
        <img src="/assets/clouddeck-192.png" alt="" width={36} height={36} />CloudDeck
      </a>
      <h1 className="closing-title">404 · Page not found</h1>
      <p className="text-[#475854]">Check the address or return to the CloudDeck homepage.</p>
      <div className="flex flex-wrap gap-3">
        <a className="action primary" href="/">Back to CloudDeck</a>
        <a className="action" href="https://github.com/dakshraman/clouddeck">GitHub</a>
      </div>
    </main>
  );
}
