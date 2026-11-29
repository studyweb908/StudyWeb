import React from 'react';
import { motion } from 'motion/react';

import { 
  LayoutDashboard, 
  Sparkles, 
  Calendar, 
  BookOpen, 
  Layers, 
  Award, 
  Network, 
  FileSpreadsheet, 
  Library, 
  BarChart2, 
  Trophy, 
  ListOrdered, 
  User, 
  Users,
  Clock, 
  Settings, 
  LogOut,
  X,
  Plus,
  Folder,
  ChevronRight,
  Image,
  Camera,
} from 'lucide-react';
import { Workspace } from './WorkspaceTypes';
import { NavIcon } from './NavIcons';

interface SidebarProps {
  activeTab: string;
  setActiveTab: (tab: string) => void;
  isOpen: boolean;
  onClose: () => void;
  onLogout: () => void;
  isFocusMode?: boolean;
  workspaces?: Workspace[];
  activeWorkspace?: Workspace | null;
  setActiveWorkspace?: (workspace: Workspace | null) => void;
  isCollapsed?: boolean;
  onToggleCollapse?: () => void;
  onOpenScanner?: () => void;
}

export default function DashboardSidebar({ 
  activeTab, 
  setActiveTab, 
  isOpen, 
  onClose, 
  onLogout, 
  isFocusMode = false,
  workspaces = [],
  activeWorkspace = null,
  setActiveWorkspace,
  onOpenScanner
}: SidebarProps) {
  const [isDesktopHovered, setIsDesktopHovered] = React.useState(false);
  const [hoveredItemId, setHoveredItemId] = React.useState<string | null>(null);

  const menuItems = [
    { id: 'dashboard', label: 'Home', icon: <LayoutDashboard className="w-4 h-4" />, colorClass: 'text-blue-600 dark:text-blue-400', bgClass: 'bg-blue-50 dark:bg-blue-950' },
    { id: 'workspaces', label: 'Workspaces', icon: <Folder className="w-4 h-4" />, colorClass: 'text-orange-600 dark:text-orange-400', bgClass: 'bg-orange-50 dark:bg-orange-950' },
    { id: 'ai-tutor', label: 'Your AI Tutor', icon: <Sparkles className="w-4 h-4" />, highlight: true, colorClass: 'text-indigo-600 dark:text-indigo-400', bgClass: 'bg-indigo-50 dark:bg-indigo-950' },
    { id: 'scan-notes', label: 'Scan Notes', icon: <Camera className="w-4 h-4" />, colorClass: 'text-pink-600 dark:text-pink-400', bgClass: 'bg-pink-50 dark:bg-pink-950' },
    { id: 'quiz-center', label: 'Quizzes', icon: <Award className="w-4 h-4" />, colorClass: 'text-yellow-600 dark:text-yellow-400', bgClass: 'bg-yellow-50 dark:bg-yellow-950' },
    { id: 'flashcards', label: 'Flashcards', icon: <Layers className="w-4 h-4" />, colorClass: 'text-emerald-600 dark:text-emerald-400', bgClass: 'bg-emerald-50 dark:bg-emerald-950' },
    { id: 'study-planner', label: 'Study Planner', icon: <Calendar className="w-4 h-4" />, colorClass: 'text-sky-600 dark:text-sky-400', bgClass: 'bg-sky-50 dark:bg-sky-950', comingSoon: true },
    { id: 'subjects', label: 'Study Subject', icon: <BookOpen className="w-4 h-4" />, colorClass: 'text-rose-600 dark:text-rose-400', bgClass: 'bg-rose-50 dark:bg-rose-950', comingSoon: true },
    { id: 'resources', label: 'Resources', icon: <Library className="w-4 h-4" />, colorClass: 'text-pink-600 dark:text-pink-400', bgClass: 'bg-pink-50 dark:bg-pink-950', comingSoon: true },
    { id: 'analytics', label: 'Analytics', icon: <BarChart2 className="w-4 h-4" />, colorClass: 'text-purple-600 dark:text-purple-400', bgClass: 'bg-purple-50 dark:bg-purple-950', comingSoon: true },
    { id: 'leaderboard', label: 'Leaderboard', icon: <ListOrdered className="w-4 h-4" />, colorClass: 'text-cyan-600 dark:text-cyan-400', bgClass: 'bg-cyan-50 dark:bg-cyan-950', comingSoon: true },
    { id: 'parent-dashboard', label: 'Parent Link', icon: <Users className="w-4 h-4" />, colorClass: 'text-cyan-700 dark:text-cyan-300', bgClass: 'bg-cyan-50 dark:bg-cyan-950', comingSoon: true },
  ];

  const renderSidebarContent = (layoutIdPrefix: string, forceExpanded = false) => {
    const isCollapsedState = !isDesktopHovered && !forceExpanded;
    return (
      <div className="flex flex-col h-full w-full overflow-hidden transform-gpu will-change-transform bg-white/88 dark:bg-[#0E1528]/88 backdrop-blur-2xl text-slate-800 dark:text-slate-100 border-r border-slate-200/80 dark:border-slate-800/80 selection:bg-[#5145F5] selection:text-white shadow-sm">
        {/* Brand Logo Header - Fixed height to prevent vertical layout shifts */}
        <div
          className={`h-16 shrink-0 flex items-center justify-between ${
            isCollapsedState ? 'px-2.5' : 'px-4'
          } border-b border-slate-200/70 dark:border-slate-800/80 bg-white/60 dark:bg-[#0E1528]/60 backdrop-blur-xl overflow-hidden transition-[padding] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]`}
        >
          <div className="flex items-center min-w-0 overflow-hidden">
            <img 
              src="/logo-inner.png" 
              alt="StudyWeb Logo" 
              className="w-8 h-8 object-contain select-none shrink-0 transform-gpu transition-transform duration-300" 
            />
            <div
              className={`min-w-0 overflow-hidden whitespace-nowrap transform-gpu will-change-transform transition-[opacity,transform,max-width,margin] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                isCollapsedState
                  ? '-translate-x-3 opacity-0 max-w-0 ml-0 pointer-events-none'
                  : 'translate-x-0 opacity-100 max-w-[160px] ml-2.5'
              }`}
            >
              <div className="flex items-center gap-1.5">
                <span className="font-extrabold text-[16px] leading-tight tracking-tight text-[#151D3B] dark:text-white truncate">
                  StudyWeb
                </span>
              </div>
              <p className="text-[10px] font-medium text-[#69779C] dark:text-[#7E8DAF] tracking-wide truncate">
                From Confusion to Clarity
              </p>
            </div>
          </div>
          
          <div className="flex items-center justify-center shrink-0">
            <button 
              onClick={onClose}
              className="md:hidden p-1.5 rounded-lg text-slate-400 hover:text-slate-800 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
              aria-label="Close Sidebar"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Nav Items (Scrollable) */}
        <div
          data-tour="nav-sidebar-overview"
          className="flex-1 overflow-y-auto overflow-x-hidden px-2.5 py-3 space-y-1 custom-scrollbar"
        >
          {menuItems.filter(i => !i.comingSoon).map((item) => {
            const isActive = activeTab === item.id;
            const isFilled = isActive || hoveredItemId === item.id;
            return (
              <button
                key={item.id}
                data-tour={`nav-${item.id}`}
                onMouseEnter={() => setHoveredItemId(item.id)}
                onMouseLeave={() => setHoveredItemId(null)}
                onClick={() => {
                  if (item.id === 'scan-notes') {
                    onClose();
                    if (onOpenScanner) {
                      onOpenScanner();
                    } else {
                      window.dispatchEvent(new CustomEvent('studyweb-open-camera-scanner'));
                    }
                    return;
                  }
                  if (item.id === 'workspaces' && setActiveWorkspace) {
                    setActiveWorkspace(null);
                  }
                  if (item.id === 'ai-tutor' && activeTab !== 'workspaces' && activeTab !== 'ai-tutor' && setActiveWorkspace) {
                    setActiveWorkspace(null);
                  }
                  setActiveTab(item.id);
                  onClose();
                }}
                className={`w-full h-11 flex items-center ${
                  isCollapsedState ? 'justify-center px-0' : 'justify-start px-3'
                } rounded-xl text-sm font-medium relative group cursor-pointer overflow-hidden whitespace-nowrap transition-colors duration-200 ${
                  isActive
                    ? item.id === 'flashcards'
                      ? 'text-emerald-700 dark:text-emerald-300 font-semibold'
                      : 'text-indigo-600 dark:text-indigo-400 font-semibold'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100/70 dark:hover:bg-white/5'
                }`}
                title={isCollapsedState ? item.label : undefined}
              >
                {isActive && (
                  <motion.div
                    layoutId={`${layoutIdPrefix}-sidebar-active-pill`}
                    transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                    className={`absolute inset-0 rounded-xl border ${
                      item.id === 'flashcards'
                        ? 'bg-emerald-50/95 dark:bg-emerald-500/15 border-emerald-200/80 dark:border-emerald-400/25'
                        : 'bg-indigo-50/95 dark:bg-indigo-500/15 border-indigo-200/70 dark:border-indigo-400/20'
                    }`}
                  />
                )}
                <motion.span
                  animate={{ scale: isFilled ? 1.08 : 1 }}
                  transition={{ type: 'spring', stiffness: 450, damping: 24 }}
                  className={`relative z-10 flex items-center justify-center w-6 h-6 shrink-0 transition-colors duration-200 ${
                    isActive
                      ? item.id === 'flashcards'
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-indigo-600 dark:text-indigo-400'
                      : hoveredItemId === item.id
                      ? item.id === 'flashcards'
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-indigo-600 dark:text-indigo-400'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {item.id === 'flashcards' ? (
                    <img
                      src="/flashcards-ai-logo.jpg"
                      alt="Flashcards"
                      className="w-[22px] h-[22px] rounded-md object-cover shadow-2xs ring-1 ring-emerald-500/35"
                    />
                  ) : (
                    <NavIcon id={item.id} filled={isFilled} className="w-[22px] h-[22px]" />
                  )}
                </motion.span>

                <div
                  className={`relative z-10 flex items-center justify-between min-w-0 overflow-hidden transform-gpu will-change-transform transition-[opacity,transform,max-width,margin] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                    isCollapsedState
                      ? '-translate-x-2 opacity-0 max-w-0 ml-0 pointer-events-none'
                      : 'translate-x-0 opacity-100 flex-1 max-w-full ml-3'
                  }`}
                >
                  <span
                    className={`tracking-tight text-[13.5px] truncate ${
                      isActive
                        ? item.id === 'flashcards'
                          ? 'font-bold text-emerald-700 dark:text-emerald-300'
                          : 'font-bold text-indigo-700 dark:text-indigo-300'
                        : ''
                    }`}
                  >
                    {item.label}
                  </span>

                  {item.highlight && (
                    <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full shrink-0 ml-1.5 ${
                      isActive
                        ? 'bg-indigo-600 text-white'
                        : 'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 border border-indigo-200/80 dark:border-indigo-800'
                    }`}>
                      AI
                    </span>
                  )}
                </div>
              </button>
            );
          })}

          {menuItems.some(i => i.comingSoon) && (
            <div className="h-7 flex items-center px-2 overflow-hidden shrink-0">
              {isCollapsedState ? (
                <div className="w-full border-t border-slate-200 dark:border-slate-800" />
              ) : (
                <span className="text-[10px] font-bold text-slate-400 dark:text-slate-500 uppercase tracking-wider truncate transform-gpu transition-opacity duration-200">
                  Coming Soon
                </span>
              )}
            </div>
          )}

          {menuItems.filter(i => i.comingSoon).map((item) => {
            return (
              <button
                key={item.id}
                disabled={true}
                onClick={(e) => {
                  e.preventDefault();
                }}
                className={`w-full h-9 flex items-center ${
                  isCollapsedState ? 'justify-center px-0' : 'justify-start px-2.5'
                } rounded-xl text-sm font-medium relative group opacity-55 grayscale cursor-not-allowed text-slate-500 dark:text-slate-400 select-none overflow-hidden whitespace-nowrap`}
                title={isCollapsedState ? `${item.label} (Coming Soon)` : `${item.label} — Coming Soon`}
              >
                <span className="flex items-center justify-center w-7 h-7 rounded-lg shrink-0 bg-slate-100 dark:bg-slate-800 text-slate-400 dark:text-slate-500">
                  {item.icon}
                </span>

                <div
                  className={`flex items-center justify-between min-w-0 overflow-hidden transform-gpu will-change-transform transition-[opacity,transform,max-width,margin] duration-200 ease-out ${
                    isCollapsedState
                      ? '-translate-x-2 opacity-0 max-w-0 ml-0 pointer-events-none'
                      : 'translate-x-0 opacity-100 flex-1 max-w-full ml-2.5'
                  }`}
                >
                  <span className="tracking-tight text-[12px] truncate">{item.label}</span>
                  <span className="text-[9px] font-semibold tracking-wider text-slate-400 dark:text-slate-500 uppercase shrink-0 bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded ml-1.5">
                    Soon
                  </span>
                </div>
              </button>
            );
          })}
        </div>

        {/* Footer / Settings & Logout */}
        <div className="p-2.5 pb-[calc(0.625rem+env(safe-area-inset-bottom,0px))] md:pb-2.5 border-t border-slate-200/70 dark:border-slate-800/80 space-y-1 bg-slate-50/70 dark:bg-[#0B1020]/70 backdrop-blur-xl flex flex-col shrink-0 overflow-hidden">
          <button
            onMouseEnter={() => setHoveredItemId('settings')}
            onMouseLeave={() => setHoveredItemId(null)}
            onClick={() => {
              setActiveTab('profile');
              onClose();
            }}
            className={`w-full h-11 flex items-center ${
              isCollapsedState ? 'justify-center px-0' : 'justify-start px-3'
            } rounded-xl text-sm font-medium cursor-pointer relative group overflow-hidden whitespace-nowrap transition-colors duration-200 ${
              activeTab === 'profile'
                ? 'text-indigo-600 dark:text-indigo-400 font-bold'
                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100/70 dark:hover:bg-white/5'
            }`}
            title="Settings"
          >
            {activeTab === 'profile' && (
              <motion.div
                layoutId={`${layoutIdPrefix}-sidebar-active-pill`}
                transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                className="absolute inset-0 rounded-xl bg-indigo-50/95 dark:bg-indigo-500/15 border border-indigo-200/70 dark:border-indigo-400/20"
              />
            )}
            <motion.span
              animate={{ scale: activeTab === 'profile' || hoveredItemId === 'settings' ? 1.08 : 1 }}
              transition={{ type: 'spring', stiffness: 450, damping: 24 }}
              className={`relative z-10 flex items-center justify-center w-6 h-6 shrink-0 transition-colors duration-200 ${
                activeTab === 'profile' || hoveredItemId === 'settings'
                  ? 'text-indigo-600 dark:text-indigo-400'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              <NavIcon id="settings" filled={activeTab === 'profile' || hoveredItemId === 'settings'} className="w-[22px] h-[22px]" />
            </motion.span>
            <span
              className={`relative z-10 tracking-tight text-[13.5px] truncate transform-gpu will-change-transform transition-[opacity,transform,max-width,margin] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                isCollapsedState
                  ? '-translate-x-2 opacity-0 max-w-0 ml-0 pointer-events-none'
                  : 'translate-x-0 opacity-100 max-w-full ml-3'
              }`}
            >
              Settings
            </span>
          </button>

          <button
            onClick={onLogout}
            className={`w-full h-11 flex items-center ${
              isCollapsedState ? 'justify-center px-0' : 'justify-start px-3'
            } rounded-xl text-sm font-medium text-rose-600 dark:text-rose-400 hover:text-rose-700 dark:hover:text-rose-300 hover:bg-rose-50/80 dark:hover:bg-rose-950/25 transition-colors duration-200 cursor-pointer group overflow-hidden whitespace-nowrap`}
            title="Logout"
          >
            <span className="flex items-center justify-center w-6 h-6 text-rose-500 dark:text-rose-400 shrink-0 transition-transform duration-200 group-hover:scale-105">
              <LogOut className="w-[20px] h-[20px]" />
            </span>
            <span
              className={`tracking-tight text-[13.5px] truncate transform-gpu will-change-transform transition-[opacity,transform,max-width,margin] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                isCollapsedState
                  ? '-translate-x-2 opacity-0 max-w-0 ml-0 pointer-events-none'
                  : 'translate-x-0 opacity-100 max-w-full ml-3'
              }`}
            >
              Logout
            </span>
          </button>
        </div>
      </div>
    );
  };

  const widthClass = isDesktopHovered ? 'md:w-64 shadow-2xl shadow-slate-900/15 dark:shadow-black/50' : 'md:w-20';

  return (
    <div className="overflow-hidden shrink-0">
      {/* Desktop/Tablet Auto-Expanding Hover Sidebar (Instagram-style) */}
      <aside
        onMouseEnter={() => setIsDesktopHovered(true)}
        onMouseLeave={() => setIsDesktopHovered(false)}
        className={`${isFocusMode ? 'hidden' : 'hidden md:block'} ${widthClass} h-full fixed top-0 left-0 z-30 transform-gpu will-change-transform translate-x-0 transition-[width,box-shadow] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] overflow-hidden`}
      >
        {renderSidebarContent('desktop')}
      </aside>

      {/* Mobile Drawer Sidebar */}
      <div
        aria-hidden={!isOpen}
        className={`fixed inset-0 z-50 md:hidden overflow-hidden transition-opacity duration-200 ease-out ${
          isOpen ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
        }`}
      >
        {/* Backdrop */}
        <div 
          onClick={onClose}
          className={`absolute inset-0 bg-black/60 backdrop-blur-xs transition-opacity duration-200 ease-out ${
            isOpen ? 'opacity-100' : 'opacity-0'
          }`} 
        />
        
        {/* Hardware-Accelerated Slide-out Panel */}
        <div
          className={`absolute top-0 bottom-0 left-0 w-64 max-w-[82vw] overflow-hidden shadow-2xl transform-gpu will-change-transform transition-transform duration-200 ease-out ${
            isOpen ? 'translate-x-0' : '-translate-x-full'
          }`}
        >
          {renderSidebarContent('mobile', true)}
        </div>
      </div>
    </div>
  );
}
