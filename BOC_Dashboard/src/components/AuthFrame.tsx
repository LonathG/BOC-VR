export function AuthFrame({ title, subtitle, children }: { title: string; subtitle: string; children: React.ReactNode }) {
  return (
    <div className="grid min-h-screen lg:grid-cols-[1fr_520px]">
      <div className="relative hidden flex-col justify-between bg-sidebar p-12 text-sidebar-text lg:flex">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-[7px] border border-[#5a4a26] bg-[#2a2418] text-[11px] font-semibold tracking-[0.06em] text-[#d8b964]">VR</div>
          <div className="text-[13.5px] font-semibold text-white">BOC VR Training</div>
        </div>
        <div className="max-w-md">
          <div className="mb-4 h-px w-12 bg-[#c9a24b]" />
          <h2 className="text-[30px] font-semibold leading-tight tracking-[-0.02em] text-white">Practice real customer conversations. Measure what matters.</h2>
          <p className="mt-4 text-[14px] leading-relaxed text-[#9c9586]">
            Immersive VR role-play with an AI customer, followed by an evidence-based assessment against the bank&apos;s training rubric.
          </p>
        </div>
        <p className="text-[11.5px] text-[#6f695d]">AI assessments are coaching guidance and are subject to human review.</p>
      </div>
      <div className="flex items-center justify-center bg-canvas p-8">
        <div className="w-full max-w-[360px]">
          <h1 className="text-[22px] font-semibold tracking-[-0.015em]">{title}</h1>
          <p className="mt-1 text-[13px] text-muted">{subtitle}</p>
          <div className="mt-7">{children}</div>
        </div>
      </div>
    </div>
  );
}
