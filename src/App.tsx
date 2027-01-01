import { Download } from 'lucide-react';

export default function App() {
  return (
    <main className="min-h-screen bg-[#0f0f11] text-[#f3f4f6] flex items-center justify-center p-6">
      <div className="flex flex-col items-center gap-4 text-center">
        <div className="space-y-1">
          <h1 className="text-xl font-semibold tracking-tight">
            Telegram Local Message Hider
          </h1>
          <p className="text-sm text-[#9ca3af]">v1.3.0</p>
        </div>
        <a
          href="/telegram-local-message-hider.zip"
          download="telegram-local-message-hider.zip"
          className="inline-flex items-center gap-2 rounded-lg bg-[#8774e1] hover:bg-[#7663d4] active:bg-[#6a57c6] px-5 py-2.5 text-sm font-medium text-white transition-colors"
        >
          <Download className="h-4 w-4" aria-hidden="true" />
          Download .zip
        </a>
      </div>
    </main>
  );
}
