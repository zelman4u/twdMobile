import React from 'react';

interface MobileFrameWrapperProps {
  isMobileChassis: boolean;
  children: React.ReactNode;
}

/**
 * Full-viewport responsive Obsidian Precision shell.
 * Edge-to-edge on phones/tablets/installed PWAs, and cleanly framed without
 * any artificial phone bezel or hardcoded status bar on wider desktop screens.
 */
export const MobileFrameWrapper: React.FC<MobileFrameWrapperProps> = ({
  children,
}) => {
  return (
    <div className="fixed inset-0 h-full w-full bg-[#050811] text-slate-100 flex flex-col items-center justify-start overflow-hidden overscroll-none [overscroll-behavior:none] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]">
      <div className="flex-1 min-h-0 w-full max-w-5xl flex flex-col bg-[#050811] lg:border-x lg:border-white/[0.06] relative overflow-hidden overscroll-none [overscroll-behavior:none]">
        {children}
      </div>
    </div>
  );
};
