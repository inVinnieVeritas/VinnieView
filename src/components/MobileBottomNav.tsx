import React from 'react';
import { Bell, Briefcase, CandlestickChart, List } from 'lucide-react';
import type { MobileTabId } from '../types/trading';

interface MobileBottomNavProps {
  activeTab: MobileTabId;
  onSelectTab: (tab: MobileTabId) => void;
  activeAlertsCount: number;
  hasUnreadTrigger?: boolean;
}

export const MobileBottomNav: React.FC<MobileBottomNavProps> = ({
  activeTab,
  onSelectTab,
  activeAlertsCount,
  hasUnreadTrigger = false,
}) => {
  const tabs: Array<{
    id: MobileTabId;
    label: string;
    icon: React.FC<{ className?: string }>;
  }> = [
    { id: 'chart', label: 'Chart', icon: CandlestickChart },
    { id: 'watchlist', label: 'Watchlist', icon: List },
    { id: 'portfolio', label: 'Portfolio', icon: Briefcase },
    { id: 'alerts', label: 'Alerts', icon: Bell },
  ];

  return (
    <nav
      aria-label="Mobile navigation"
      className="lg:hidden shrink-0 border-t border-[#2a2e39] bg-[#131722] pb-[env(safe-area-inset-bottom)]"
    >
      <div className="grid h-14 grid-cols-4">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => onSelectTab(tab.id)}
              className={`relative flex flex-col items-center justify-center gap-0.5 transition-colors ${
                isActive ? 'text-[#2962ff]' : 'text-[#787b86] active:text-white'
              }`}
            >
              {isActive && (
                <span className="absolute top-0 left-1/2 h-0.5 w-8 -translate-x-1/2 rounded-b bg-[#2962ff]" />
              )}
              <span className="relative">
                <Icon className="h-5 w-5" />
                {tab.id === 'alerts' && (activeAlertsCount > 0 || hasUnreadTrigger) && (
                  <span
                    className={`absolute -top-1 -right-2 flex min-w-[15px] items-center justify-center rounded-full px-1 text-[9px] font-bold tabular-nums text-white ${
                      hasUnreadTrigger ? 'bg-amber-500' : 'bg-[#2962ff]'
                    }`}
                  >
                    {activeAlertsCount > 99 ? '99+' : activeAlertsCount || '!'}
                  </span>
                )}
              </span>
              <span className="text-[10px] font-medium tracking-tight">{tab.label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
};
