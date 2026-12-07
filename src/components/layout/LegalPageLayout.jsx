export default function LegalPageLayout({ title, updated, children }) {
  return (
    <div className="container page-block">
      <div className="mx-auto max-w-3xl px-5 mobile:px-6 tablet:px-0">
        <header className="mb-8">
          <h1 className="text-3xl font-extrabold text-text md:text-4xl">{title}</h1>
          {updated && (
            <p className="mt-2 text-sm text-text-muted">Last updated: {updated}</p>
          )}
        </header>
        <div className="legal-body">{children}</div>
      </div>
    </div>
  );
}
