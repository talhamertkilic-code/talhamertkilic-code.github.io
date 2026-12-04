'use client';

/**
 * The root layout itself failed, so nothing of it is available: no global
 * stylesheet, no fonts, no cookie banner. Next renders this as a document of
 * its own (it must carry <html> and <body>) and metadata exports are not
 * allowed here, hence the <title> element. Styled inline, in the brand's two
 * colours, and kept to what a person needs: what happened and a way back.
 */
export default function GlobalError({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  return (
    <html lang="tr">
      <body
        style={{
          margin: 0,
          minHeight: '100vh',
          display: 'grid',
          placeItems: 'center',
          background: '#0d0d0f',
          color: '#f5f5f5',
          fontFamily: 'Georgia, "Times New Roman", serif',
        }}
      >
        <title>Beklenmeyen hata · Mevzudar</title>
        <main style={{ maxWidth: 560, padding: '48px 24px' }}>
          <p style={{ fontFamily: 'ui-monospace, monospace', fontSize: 12, letterSpacing: '0.2em', color: '#f61b31' }}>
            §500 · MEVZUDAR
          </p>
          <h1 style={{ fontSize: 40, lineHeight: 1.1, margin: '16px 0 12px', fontWeight: 600 }}>Bir şey ters gitti.</h1>
          <p style={{ fontFamily: 'system-ui, sans-serif', fontSize: 16, lineHeight: 1.7, color: '#a3a09b' }}>
            Hata bizde. Yeniden denemek güvenlidir; onaylanmamış hiçbir e-posta gönderilmez.
          </p>
          {error.digest && (
            <p style={{ fontFamily: 'ui-monospace, monospace', fontSize: 12, color: '#a3a09b' }}>
              başvuru kodu: {error.digest}
            </p>
          )}
          <div style={{ display: 'flex', gap: 12, marginTop: 28, flexWrap: 'wrap' }}>
            <button
              type="button"
              onClick={() => retry()}
              style={{
                fontFamily: 'system-ui, sans-serif',
                fontSize: 15,
                fontWeight: 600,
                padding: '12px 22px',
                borderRadius: 999,
                border: 0,
                background: '#f5f5f5',
                color: '#0d0d0f',
                cursor: 'pointer',
              }}
            >
              Yeniden dene
            </button>
            {/* A plain anchor: the router is part of what may have failed. */}
            {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
            <a
              href="/"
              style={{
                fontFamily: 'system-ui, sans-serif',
                fontSize: 15,
                padding: '12px 22px',
                borderRadius: 999,
                border: '1px solid rgba(255,255,255,0.18)',
                color: '#f5f5f5',
                textDecoration: 'none',
              }}
            >
              Ana sayfa
            </a>
          </div>
        </main>
      </body>
    </html>
  );
}
