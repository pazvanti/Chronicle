import React, { createContext, useContext, useState, useEffect, useCallback, useMemo, useRef, ReactNode } from 'react';
import confetti from 'canvas-confetti';
import {
  EpubBook,
  EpubChapter,
  EpubMetadata,
  AppViewMode,
  PrimaryAppMode,
  PRIMARY_MODE_MAP,
  PRIMARY_DEFAULT_VIEWS,
  EditorSubMode,
  ReaderTheme,
  ReaderFont,
  CustomPaperTone,
  DEFAULT_CUSTOM_PAPER_TONE,
  EpubTocItem,
  EpubManifestItem,
  EpubAsset,
  CharacterProfile,
  CharacterTraitItem,
  StoryTimeline,
  TimelineSegment,
  TimelineEvent,
  LocationCodexEntry,
  LocationFeatureItem,
  AuthorComment,
  CastPresenceMatrix,
  StorySnapshot,
  StorySnapshotData,
  SnapshotRestoreOptions,
  ProjectFolder,
} from '../types/project';
import { analyzeCastPresence, AnalysisProgress } from '../services/analysis/presenceAnalysisService';
import {
  unwrapCommentHighlightInHtml,
  updateCommentHighlightColorInHtml,
  DEFAULT_HIGHLIGHT_COLOR,
  reconcileChapterComments,
} from '../services/epub/commentHighlightService';
import { parseEpub } from '../services/epub/epubParser';
import { exportEpub } from '../services/epub/epubExporter';
import { createSampleEpubBook, createNewBlankEpubBook, createDefaultCoverSvg, isDefaultCover } from '../services/epub/sampleEpub';
import { splitChapter, splitChapterAtHeadingIndex, splitChapterAtText } from '../services/epub/chapterSplitter';
import { calculateWordCount, wrapInXhtml, restoreAssetUrls } from '../services/epub/htmlUtils';
import { getDirectory } from '../services/epub/pathUtils';
import { CSS_PRESETS } from '../services/epub/cssPresets';
import {
  buildBinderTree,
  flattenBinderTree,
  moveBinderItem,
  moveItemToEndOfRoot,
  deleteFolderFromTree,
} from '../services/epub/binderTree';
import { getStoredSettings, updateStoredSettings } from '../services/epub/settingsStorage';
import {
  saveChronicleProject,
  parseChronicleProject,
  isChronicleProjectFile,
} from '../services/epub/projectFormat';
import { isMarkdownFile, parseMarkdownToBook } from '../services/epub/markdownImporter';
import { isDocxFile, parseDocxToBook } from '../services/epub/docxImporter';
import { WebDavConfig, StorageTarget, WebDavFileMetadata } from '../types/cloud';
import { UiTheme, CustomTheme } from '../types/theme';
import { applyActiveTheme, resolvePaletteSecondary } from '../services/theme/customThemeService';
import { saveWebDavConfig, deleteWebDavConfig } from '../services/cloud/webdavStorage';
import {
  loadAllSettings,
  saveSetting,
  saveSettings,
  ZenModeSettings,
  DEFAULT_ZEN_SETTINGS,
  DEFAULT_CHRONICLE_SETTINGS,
  StartupBehavior,
} from '../services/storage/indexedDbSettings';
import {
  LibraryBookItem,
  getLibraryItems,
  saveLibraryItem,
  removeLibraryItem,
  createCoverThumbnail,
  getOrGenerateSpineColor,
} from '../services/library/libraryStorage';
import { uploadFile, downloadFile, getFileMetadata } from '../services/cloud/webdavClient';
import { isKeyMatch } from '../utils/platform';
import {
  isTauri,
  pickFileToOpen,
  pickFileToSave,
  readLocalBinaryFile,
  writeLocalBinaryFile,
  checkLocalFileExists,
  saveFileWithDialog,
} from '../services/native/tauriFs';
import {
  saveDesktopSession,
  saveCloudDesktopSession,
  getDesktopSession,
  updateDesktopSessionChapter,
  clearDesktopSession,
} from '../services/native/desktopSession';
import {
  UpdateCheckResult,
  checkForUpdates,
  getCachedUpdate,
} from '../services/update/updateChecker';
import { useTranslation } from '../i18n/I18nContext';

export interface PendingUnsavedAction {
  actionType: 'new' | 'open' | 'sample' | 'cloud' | 'close';
  title: string;
  description: string;
  targetName?: string;
  onProceed: () => void | Promise<void>;
}

export interface NotificationAction {
  label: string;
  onClick: () => void;
}

export interface NotificationState {
  type: 'success' | 'error' | 'info' | 'update';
  message: string;
  title?: string;
  action?: NotificationAction;
}

export interface OpenFileSession {
  id: string;
  book: EpubBook;
  bookSessionId: string;
  storageTarget: StorageTarget | null;
  localFilePath: string | null;
  cloudFileName: string | null;
  cloudHref?: string | null;
  cloudLastModified?: string | null;
  cloudLastModifiedTimestamp?: number | null;
  cloudEtag?: string | null;
  cloudSize?: number | null;
  isDirty: boolean;
  activeChapterId: string | null;
  activeTimelineId: string | null;
  activeCommentId: string | null;
  customCss: string;
  lastAutoSavedAt: Date | null;
  castPresenceData: CastPresenceMatrix | null;
  isPresenceCacheValid: boolean;
}

interface EpubContextType {
  openFiles: OpenFileSession[];
  activeFileId: string | null;
  switchOpenFile: (fileId: string) => void;
  closeOpenFile: (fileId: string, force?: boolean) => Promise<void>;
  checkAndReloadCloudFileIfUpdated?: () => Promise<void>;

  book: EpubBook | null;
  bookSessionId: string;
  refreshBookSession: () => void;
  isLoading: boolean;
  isSaving: boolean;
  activeChapterId: string | null;
  activeChapter: EpubChapter | null;
  viewMode: AppViewMode;
  editorSubMode: EditorSubMode;
  readerTheme: ReaderTheme;
  customPaperTone: CustomPaperTone;
  readerFont: ReaderFont;
  readerFontSize: number;
  readerLineHeight: number;
  readerMarginWidth: number;
  editorLayout: 'page' | 'widescreen';
  setEditorLayout: (layout: 'page' | 'widescreen') => void;
  editorWidth: number;
  setEditorWidth: (width: number) => void;
  isDirty: boolean;
  notification: NotificationState | null;

  sidebarCollapsed: boolean;
  setSidebarCollapsed: React.Dispatch<React.SetStateAction<boolean>>;
  toggleSidebar: () => void;

  totalWordCount: number;
  totalReadingTimeMinutes: number;

  customCss: string;
  setCustomCss: (css: string) => void;
  applyCustomCssToBook: (css: string) => void;

  primaryMode: PrimaryAppMode;
  setPrimaryMode: (mode: PrimaryAppMode) => void;
  lastWriteView: AppViewMode;
  lastKnowledgeBaseView: AppViewMode;
  lastPublishView: AppViewMode;
  setViewMode: (mode: AppViewMode) => void;
  setEditorSubMode: (mode: EditorSubMode) => void;
  setReaderTheme: (theme: ReaderTheme) => void;
  setCustomPaperTone: (tone: Partial<CustomPaperTone>) => void;
  setReaderFont: (font: ReaderFont) => void;
  setReaderFontSize: (size: number) => void;
  setReaderLineHeight: (lh: number) => void;
  setReaderMarginWidth: (width: number) => void;
  setActiveChapterId: (id: string) => void;

  loadEpubFile: (file: File, force?: boolean) => Promise<void>;
  loadAnyFile: (file: File, force?: boolean) => Promise<void>;
  openLocalDocument: (targetPath?: string, force?: boolean, initialChapterId?: string | null, isRestore?: boolean) => Promise<void>;
  loadSampleBook: (force?: boolean) => Promise<void>;
  createNewBook: (title?: string, author?: string, force?: boolean) => Promise<void>;
  saveProject: (overrideTarget?: StorageTarget, customFilename?: string, targetSubPath?: string, forceSaveAs?: boolean, isAutoSave?: boolean) => Promise<void>;
  saveAs: (target: StorageTarget, filename?: string, targetSubPath?: string) => Promise<void>;
  loadFromCloud: (href: string, filename: string, force?: boolean, relativePath?: string, restoreChapterId?: string | null, isRestore?: boolean) => Promise<void>;
  autoSaveEnabled: boolean;
  setAutoSaveEnabled: (enabled: boolean) => Promise<void>;
  autoSaveInterval: number;
  setAutoSaveInterval: (interval: number) => Promise<void>;
  lastAutoSavedAt: Date | null;
  folders: ProjectFolder[];
  createFolder: (name?: string, parentId?: string | null, targetIndex?: number) => string;
  updateFolder: (folderId: string, updates: Partial<ProjectFolder>) => void;
  deleteFolder: (folderId: string, deleteChapters?: boolean) => void;
  toggleFolderExpanded: (folderId: string) => void;
  reorderBinderItem: (
    sourceId: string,
    sourceType: 'folder' | 'chapter',
    targetId: string,
    targetType: 'folder' | 'chapter',
    position: 'before' | 'after' | 'inside'
  ) => void;
  moveItemToRootEnd: (sourceId: string, sourceType: 'folder' | 'chapter') => void;
  updateChapterContent: (chapterId: string, newContent: string) => void;
  updateChapterTitle: (chapterId: string, newTitle: string) => void;
  reorderChapters: (fromIndex: number, toIndex: number) => void;
  deleteChapter: (chapterId: string) => void;
  addBlankChapter: (title?: string, insertAfterChapterId?: string, folderId?: string | null) => void;
  splitCurrentChapter: (part1: string, part2: string, newTitle: string) => void;
  splitAtHeading: (chapterId: string, headingIndex: number, newTitle?: string) => void;
  splitAtTextMarker: (chapterId: string, textMarker: string, newTitle?: string) => void;
  updateMetadata: (updates: Partial<EpubMetadata>, suppressNotification?: boolean) => void;
  updateToc: (newToc: EpubTocItem[]) => void;
  updateCoverImage: (file: File | Blob, mediaType?: string) => Promise<void>;
  generateCustomCover: (svgString: string) => Promise<void>;
  resetToDefaultCover: () => Promise<void>;
  exportAndDownload: () => Promise<boolean>;
  showNotification: (
    type: 'success' | 'error' | 'info' | 'update',
    message: string,
    action?: NotificationAction,
    duration?: number,
    title?: string
  ) => void;
  dismissNotification: () => void;

  storageTarget: StorageTarget | null;
  setStorageTarget: (target: StorageTarget | null) => void;
  localFilePath: string | null;
  setLocalFilePath: (path: string | null) => void;
  cloudFileName: string | null;
  setCloudFileName: (name: string | null) => void;
  webdavConfig: WebDavConfig | null;
  isWebDavConnected: boolean;
  updateWebDavConfig: (config: WebDavConfig | null) => Promise<void>;

  isWebDavConfigOpen: boolean;
  setIsWebDavConfigOpen: (open: boolean) => void;
  isSaveDestinationOpen: boolean;
  setIsSaveDestinationOpen: (open: boolean) => void;
  isSaveAsOpen: boolean;
  setIsSaveAsOpen: (open: boolean) => void;
  isCloudBrowserOpen: boolean;
  setIsCloudBrowserOpen: (open: boolean) => void;
  isCloudDesktopNoticeOpen: boolean;
  setIsCloudDesktopNoticeOpen: (open: boolean) => void;

  isWelcomeModalOpen: boolean;
  setIsWelcomeModalOpen: (open: boolean) => void;
  showWelcomeOnStartup: boolean;
  setShowWelcomeOnStartup: (enabled: boolean) => Promise<void>;

  isExportModalOpen: boolean;
  setIsExportModalOpen: (open: boolean) => void;

  isCharacterSidebarOpen: boolean;
  setIsCharacterSidebarOpen: React.Dispatch<React.SetStateAction<boolean>>;
  isCharacterSidebarDocked: boolean;
  setIsCharacterSidebarDocked: (docked: boolean | ((prev: boolean) => boolean)) => void;

  isLocationSidebarOpen: boolean;
  setIsLocationSidebarOpen: React.Dispatch<React.SetStateAction<boolean>>;
  isLocationSidebarDocked: boolean;
  setIsLocationSidebarDocked: (docked: boolean | ((prev: boolean) => boolean)) => void;

  uiTheme: UiTheme;
  setUiTheme: (theme: UiTheme) => void;
  customThemes: CustomTheme[];
  saveCustomTheme: (theme: CustomTheme) => void;
  deleteCustomTheme: (id: string) => void;
  duplicateCustomTheme: (id: string) => CustomTheme | null;
  applyCustomTheme: (theme: CustomTheme) => void;

  minimalistMode: boolean;
  setMinimalistMode: (minimalist: boolean | ((prev: boolean) => boolean)) => void;
  toggleMinimalistMode: () => void;

  isZenMode: boolean;
  setZenMode: (zen: boolean | ((prev: boolean) => boolean)) => void;
  toggleZenMode: () => void;
  zenSettings: ZenModeSettings;
  updateZenSettings: (partial: Partial<ZenModeSettings>) => void;
  todayWordsCount: number;

  isSettingsOpen: boolean;
  setIsSettingsOpen: (open: boolean) => void;
  settingsInitialTab: 'appearance' | 'themes' | 'cloud' | 'editor' | 'general' | 'updates' | 'helpChronicle';
  openSettings: (tab?: 'appearance' | 'themes' | 'cloud' | 'editor' | 'general' | 'updates' | 'helpChronicle') => void;
  closeSettings: () => void;

  checkUpdatesOnStartup: boolean;
  setCheckUpdatesOnStartup: (enabled: boolean) => Promise<void>;
  isUpdateAvailable: boolean;
  latestRelease: UpdateCheckResult | null;
  checkForUpdatesManually: (forceRefresh?: boolean) => Promise<UpdateCheckResult>;

  pendingUnsavedAction: PendingUnsavedAction | null;
  setPendingUnsavedAction: (action: PendingUnsavedAction | null) => void;

  characters: CharacterProfile[];
  addCharacter: (char?: Partial<CharacterProfile>) => string;
  updateCharacter: (id: string, updates: Partial<CharacterProfile>) => void;
  deleteCharacter: (id: string) => void;
  toggleCharacterTrait: (characterId: string, traitId: string) => void;
  addCharacterTrait: (characterId: string, traitText: string, category?: string) => void;
  removeCharacterTrait: (characterId: string, traitId: string) => void;

  locations: LocationCodexEntry[];
  addLocation: (loc?: Partial<LocationCodexEntry>) => string;
  updateLocation: (id: string, updates: Partial<LocationCodexEntry>) => void;
  deleteLocation: (id: string) => void;
  toggleLocationFeature: (locationId: string, featureId: string) => void;
  addLocationFeature: (locationId: string, name: string, category?: string) => void;
  removeLocationFeature: (locationId: string, featureId: string) => void;

  timelines: StoryTimeline[];
  activeTimelineId: string | null;
  setActiveTimelineId: (id: string | null) => void;
  createTimeline: (tl?: Partial<StoryTimeline>) => string;
  updateTimeline: (id: string, updates: Partial<StoryTimeline>) => void;
  deleteTimeline: (id: string) => void;
  addTimelineSegment: (timelineId: string, name?: string) => void;
  updateTimelineSegment: (timelineId: string, segmentId: string, updates: Partial<TimelineSegment>) => void;
  deleteTimelineSegment: (timelineId: string, segmentId: string) => void;
  addTimelineEvent: (timelineId: string, segmentId: string, event: Partial<TimelineEvent>) => void;
  updateTimelineEvent: (timelineId: string, segmentId: string, eventId: string, updates: Partial<TimelineEvent>) => void;
  deleteTimelineEvent: (timelineId: string, segmentId: string, eventId: string) => void;

  comments: AuthorComment[];
  chapterComments: AuthorComment[];
  activeCommentId: string | null;
  setActiveCommentId: (id: string | null) => void;
  isCommentsSidebarOpen: boolean;
  setIsCommentsSidebarOpen: (open: boolean) => void;
  isCommentsSidebarDocked: boolean;
  setIsCommentsSidebarDocked: (docked: boolean | ((prev: boolean) => boolean)) => void;
  showCommentHighlights: boolean;
  setShowCommentHighlights: (show: boolean) => void;
  toggleCommentHighlights: () => void;
  addComment: (
    chapterId: string,
    selectedText: string,
    commentText: string,
    color?: string,
    customId?: string,
    newChapterContent?: string
  ) => AuthorComment;
  updateComment: (commentId: string, updates: { comment?: string; color?: string }) => void;
  deleteComment: (commentId: string) => void;

  snapshots: StorySnapshot[];
  isSnapshotsModalOpen: boolean;
  setIsSnapshotsModalOpen: (open: boolean) => void;
  createSnapshot: (name?: string, description?: string) => StorySnapshot;
  updateSnapshot: (id: string, updates: { name?: string; description?: string }) => void;
  deleteSnapshot: (id: string) => void;
  restoreSnapshot: (id: string, options?: SnapshotRestoreOptions) => void;

  castPresenceData: CastPresenceMatrix | null;
  isPresenceCacheValid: boolean;
  isPresenceAnalyzing: boolean;
  presenceProgress: AnalysisProgress | null;
  runCastPresenceAnalysis: (force?: boolean) => Promise<CastPresenceMatrix | null>;
  invalidatePresenceCache: () => void;

  libraryItems: LibraryBookItem[];
  isLibraryOpen: boolean;
  setIsLibraryOpen: (open: boolean) => void;
  removeLibraryBook: (id: string) => Promise<void>;
  startupBehavior: StartupBehavior;
  setStartupBehavior: (behavior: StartupBehavior) => Promise<void>;
  recordToLibrary: (
    bookToRecord: EpubBook,
    source: 'local' | 'cloud',
    filePath?: string | null,
    cloudHref?: string | null,
    cloudFileName?: string | null,
    fileType?: 'chronicle' | 'epub' | 'markdown' | 'docx'
  ) => Promise<void>;
}

const EpubContext = createContext<EpubContextType | undefined>(undefined);

export const EpubProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const { t } = useTranslation();
  const initialSettings = getStoredSettings();
  const [openFiles, setOpenFiles] = useState<OpenFileSession[]>([]);
  const [activeFileId, setActiveFileId] = useState<string | null>(null);
  const openFilesRef = useRef<OpenFileSession[]>([]);
  const activeFileIdRef = useRef<string | null>(null);

  useEffect(() => {
    openFilesRef.current = openFiles;
  }, [openFiles]);

  useEffect(() => {
    activeFileIdRef.current = activeFileId;
  }, [activeFileId]);

  const [book, setBook] = useState<EpubBook | null>(null);
  const [bookSessionId, setBookSessionId] = useState<string>(() => `book_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);
  const refreshBookSession = useCallback(() => {
    setBookSessionId(`book_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);
  }, []);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [activeChapterId, setActiveChapterId] = useState<string | null>(null);
  const [viewMode, setViewModeState] = useState<AppViewMode>(initialSettings.viewMode);
  const [lastWriteView, setLastWriteView] = useState<AppViewMode>(() =>
    ['editor', 'reader', 'inspector'].includes(initialSettings.viewMode) ? initialSettings.viewMode : 'editor'
  );
  const [lastKnowledgeBaseView, setLastKnowledgeBaseView] = useState<AppViewMode>(() =>
    ['timeline', 'cast-grid', 'characters', 'locations'].includes(initialSettings.viewMode) ? initialSettings.viewMode : 'cast-grid'
  );
  const [lastPublishView, setLastPublishView] = useState<AppViewMode>(() =>
    ['cover', 'styles', 'toc', 'metadata', 'assets'].includes(initialSettings.viewMode) ? initialSettings.viewMode : 'cover'
  );

  const primaryMode: PrimaryAppMode = useMemo(() => {
    return PRIMARY_MODE_MAP[viewMode] || 'write';
  }, [viewMode]);
  const [editorSubMode, setEditorSubModeState] = useState<EditorSubMode>(initialSettings.editorSubMode);
  const [readerTheme, setReaderThemeState] = useState<ReaderTheme>(initialSettings.readerTheme);
  const [customPaperTone, setCustomPaperToneState] = useState<CustomPaperTone>(
    initialSettings.customPaperTone || DEFAULT_CUSTOM_PAPER_TONE
  );
  const [readerFont, setReaderFontState] = useState<ReaderFont>(initialSettings.readerFont);
  const [readerFontSize, setReaderFontSizeState] = useState<number>(initialSettings.readerFontSize);
  const [readerLineHeight, setReaderLineHeightState] = useState<number>(initialSettings.readerLineHeight);
  const [readerMarginWidth, setReaderMarginWidthState] = useState<number>(initialSettings.readerMarginWidth);
  const [editorLayout, setEditorLayoutState] = useState<'page' | 'widescreen'>(initialSettings.editorLayout || 'page');
  const [editorWidth, setEditorWidthState] = useState<number>(() => {
    const fromStorage = initialSettings.editorWidth;
    if (typeof fromStorage === 'number' && fromStorage >= 600) {
      return fromStorage;
    }
    return DEFAULT_CHRONICLE_SETTINGS.editorWidth || 820;
  });
  const [customCss, setCustomCss] = useState<string>('');
  const [isDirty, setIsDirtyState] = useState<boolean>(false);
  const isSavingRef = useRef<boolean>(false);
  const bookRef = useRef<EpubBook | null>(null);

  const [storageTarget, setStorageTarget] = useState<StorageTarget | null>(null);
  const [localFilePath, setLocalFilePath] = useState<string | null>(null);
  const [cloudFileName, setCloudFileName] = useState<string | null>(null);
  const [webdavConfig, setWebdavConfig] = useState<WebDavConfig | null>(null);
  const [isWebDavConnected, setIsWebDavConnected] = useState<boolean>(false);

  const [isWebDavConfigOpen, setIsWebDavConfigOpen] = useState<boolean>(false);
  const [isSaveDestinationOpen, setIsSaveDestinationOpen] = useState<boolean>(false);
  const [isSaveAsOpen, setIsSaveAsOpen] = useState<boolean>(false);
  const [isCloudBrowserOpen, setIsCloudBrowserOpen] = useState<boolean>(false);
  const [isCloudDesktopNoticeOpen, setIsCloudDesktopNoticeOpen] = useState<boolean>(false);

  const [autoSaveEnabled, setAutoSaveEnabledState] = useState<boolean>(
    initialSettings.autoSaveEnabled ?? isTauri()
  );
  const [autoSaveInterval, setAutoSaveIntervalState] = useState<number>(
    initialSettings.autoSaveInterval ?? 60
  );
  const [lastAutoSavedAt, setLastAutoSavedAt] = useState<Date | null>(null);

  const setAutoSaveEnabled = useCallback(async (enabled: boolean) => {
    setAutoSaveEnabledState(enabled);
    await saveSetting('autoSaveEnabled', enabled);
  }, []);

  const setAutoSaveInterval = useCallback(async (interval: number) => {
    setAutoSaveIntervalState(interval);
    await saveSetting('autoSaveInterval', interval);
  }, []);

  const [uiTheme, setUiThemeState] = useState<UiTheme>('classic-dark');
  const [minimalistMode, setMinimalistModeState] = useState<boolean>(false);
  const [isZenMode, setIsZenModeState] = useState<boolean>(false);
  const [zenSettings, setZenSettingsState] = useState<ZenModeSettings>(DEFAULT_ZEN_SETTINGS);
  const [todayWordsCount, setTodayWordsCount] = useState<number>(0);
  const baselineBookWordsRef = useRef<number | null>(null);

  const [castPresenceData, setCastPresenceData] = useState<CastPresenceMatrix | null>(null);
  const [isPresenceCacheValid, setIsPresenceCacheValid] = useState<boolean>(false);
  const [isPresenceAnalyzing, setIsPresenceAnalyzing] = useState<boolean>(false);
  const [presenceProgress, setPresenceProgress] = useState<AnalysisProgress | null>(null);

  const invalidatePresenceCache = useCallback(() => {
    setIsPresenceCacheValid(false);
  }, []);

  const [isSettingsOpen, setIsSettingsOpen] = useState<boolean>(false);
  const [settingsInitialTab, setSettingsInitialTab] = useState<'appearance' | 'themes' | 'cloud' | 'editor' | 'general' | 'updates' | 'helpChronicle'>('appearance');

  const [checkUpdatesOnStartup, setCheckUpdatesOnStartupState] = useState<boolean>(true);
  const [isUpdateAvailable, setIsUpdateAvailable] = useState<boolean>(false);
  const [latestRelease, setLatestRelease] = useState<UpdateCheckResult | null>(() => getCachedUpdate());

  const setCheckUpdatesOnStartup = useCallback(async (enabled: boolean) => {
    setCheckUpdatesOnStartupState(enabled);
    await saveSetting('checkUpdatesOnStartup', enabled);
    try {
      localStorage.setItem('chronicle_check_updates_on_startup', String(enabled));
    } catch {
      // ignore
    }
  }, []);

  const checkForUpdatesManually = useCallback(async (forceRefresh = true): Promise<UpdateCheckResult> => {
    const res = await checkForUpdates(forceRefresh);
    if (res.hasUpdate) {
      setIsUpdateAvailable(true);
      setLatestRelease(res);
    } else {
      setIsUpdateAvailable(false);
      if (!res.error) {
        setLatestRelease(res);
      }
    }
    return res;
  }, []);

  const openSettings = useCallback((tab: 'appearance' | 'themes' | 'cloud' | 'editor' | 'general' | 'updates' | 'helpChronicle' = 'appearance') => {
    const effectiveTab = (!isTauri() && tab === 'cloud') ? 'appearance' : tab;
    setSettingsInitialTab(effectiveTab);
    setIsSettingsOpen(true);
  }, []);

  const closeSettings = useCallback(() => {
    setIsSettingsOpen(false);
  }, []);

  const [customThemes, setCustomThemes] = useState<CustomTheme[]>([]);

  const setUiTheme = useCallback((theme: UiTheme) => {
    setUiThemeState(theme);
    applyActiveTheme(theme, customThemes);
    saveSetting('uiTheme', theme);
  }, [customThemes]);

  const saveCustomTheme = useCallback((theme: CustomTheme) => {
    setCustomThemes(prev => {
      const idx = prev.findIndex(t => t.id === theme.id);
      let updated: CustomTheme[];
      if (idx >= 0) {
        updated = [...prev];
        updated[idx] = { ...theme, updatedAt: new Date().toISOString() };
      } else {
        updated = [...prev, theme];
      }
      saveSetting('customThemes' as any, updated);
      return updated;
    });
  }, []);

  const deleteCustomTheme = useCallback((id: string) => {
    setCustomThemes(prev => {
      const updated = prev.filter(t => t.id !== id);
      saveSetting('customThemes' as any, updated);
      return updated;
    });
    setUiThemeState(current => {
      if (current === id) {
        applyActiveTheme('classic-dark', []);
        saveSetting('uiTheme', 'classic-dark');
        return 'classic-dark';
      }
      return current;
    });
  }, []);

  const duplicateCustomTheme = useCallback((id: string): CustomTheme | null => {
    const source = customThemes.find(t => t.id === id);
    if (!source) return null;
    const copy: CustomTheme = {
      ...source,
      id: `custom-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      name: `${source.name} (Copy)`,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    saveCustomTheme(copy);
    return copy;
  }, [customThemes, saveCustomTheme]);

  const applyCustomTheme = useCallback((theme: CustomTheme) => {
    saveCustomTheme(theme);
    setUiThemeState(theme.id);
    const updatedList = customThemes.some(t => t.id === theme.id)
      ? customThemes.map(t => t.id === theme.id ? theme : t)
      : [...customThemes, theme];
    applyActiveTheme(theme.id, updatedList);
    saveSetting('uiTheme', theme.id);
  }, [customThemes, saveCustomTheme]);

  const [showWelcomeOnStartup, setShowWelcomeOnStartupState] = useState<boolean>(() => {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        const saved = localStorage.getItem('chronicle_show_welcome_on_startup');
        if (saved !== null) {
          return saved === 'true';
        }
      }
    } catch {
      /* ignore */
    }
    return true;
  });

  const isMountedRef = useRef<boolean>(true);
  useEffect(() => {
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const showWelcomeOnStartupRef = useRef<boolean>(showWelcomeOnStartup);
  useEffect(() => {
    showWelcomeOnStartupRef.current = showWelcomeOnStartup;
  }, [showWelcomeOnStartup]);

  const [isWelcomeModalOpen, setIsWelcomeModalOpen] = useState<boolean>(() => {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        const saved = localStorage.getItem('chronicle_show_welcome_on_startup');
        if (saved !== null) {
          return saved === 'true';
        }
      }
    } catch {
      /* ignore */
    }
    return true;
  });

  const setShowWelcomeOnStartup = useCallback(async (enabled: boolean) => {
    setShowWelcomeOnStartupState(enabled);
    showWelcomeOnStartupRef.current = enabled;
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        localStorage.setItem('chronicle_show_welcome_on_startup', String(enabled));
      }
    } catch {
      /* ignore */
    }
    await saveSetting('showWelcomeOnStartup', enabled);
  }, []);

  const [libraryItems, setLibraryItems] = useState<LibraryBookItem[]>([]);
  const [isLibraryOpen, setIsLibraryOpen] = useState<boolean>(false);
  const [startupBehavior, setStartupBehaviorState] = useState<StartupBehavior>('previous');
  const startupBehaviorRef = useRef<StartupBehavior>('previous');

  useEffect(() => {
    getLibraryItems()
      .then(items => {
        if (isMountedRef.current) {
          setLibraryItems(items);
        }
      })
      .catch(err => {
        console.warn('[Library] Failed to load library items on mount:', err);
      });
  }, []);

  const setStartupBehavior = useCallback(async (behavior: StartupBehavior) => {
    setStartupBehaviorState(behavior);
    startupBehaviorRef.current = behavior;
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        localStorage.setItem('chronicle_startup_behavior', behavior);
      }
    } catch {
      /* ignore */
    }
    await saveSetting('startupBehavior', behavior);
  }, []);

  const removeLibraryBook = useCallback(async (id: string) => {
    try {
      await removeLibraryItem(id);
      const updated = await getLibraryItems();
      setLibraryItems(updated);
    } catch (err) {
      console.warn('[Library] Failed to remove book from library:', err);
    }
  }, []);

  const recordToLibrary = useCallback(
    async (
      bookToRecord: EpubBook,
      source: 'local' | 'cloud',
      filePath?: string | null,
      cloudHref?: string | null,
      cloudFileName?: string | null,
      fileType: 'chronicle' | 'epub' | 'markdown' | 'docx' = 'chronicle'
    ) => {
      try {
        const id =
          source === 'cloud'
            ? `cloud:${cloudHref || cloudFileName || bookToRecord.metadata.title}`
            : `local:${filePath || bookToRecord.metadata.identifier || bookToRecord.metadata.title}`;

        let coverThumb: string | undefined;
        if (bookToRecord.coverImageUrl) {
          try {
            coverThumb = await createCoverThumbnail(bookToRecord.coverImageUrl);
          } catch (e) {
            console.warn('[Library] Could not generate cover thumbnail:', e);
          }
        }

        const totalWords = bookToRecord.chapters.reduce(
          (acc, ch) => acc + (ch.wordCount || calculateWordCount(ch.content || '')),
          0
        );

        const item: LibraryBookItem = {
          id,
          title: bookToRecord.metadata.title || 'Untitled Manuscript',
          author: bookToRecord.metadata.creator || undefined,
          source,
          filePath: filePath || undefined,
          cloudHref: cloudHref || undefined,
          cloudFileName: cloudFileName || undefined,
          fileType,
          coverDataUrl: coverThumb,
          lastOpened: Date.now(),
          chapterCount: bookToRecord.chapters.length,
          wordCount: totalWords,
          spineColor: getOrGenerateSpineColor(bookToRecord.metadata.title || 'Untitled'),
        };

        await saveLibraryItem(item);
        const updated = await getLibraryItems();
        setLibraryItems(updated);
      } catch (err) {
        console.warn('[Library] Failed to record book to library:', err);
      }
    },
    []
  );

  const [isExportModalOpen, setIsExportModalOpen] = useState<boolean>(false);
  const [isCharacterSidebarOpen, setIsCharacterSidebarOpen] = useState<boolean>(false);
  const [isLocationSidebarOpen, setIsLocationSidebarOpen] = useState<boolean>(false);
  const [activeCommentId, setActiveCommentId] = useState<string | null>(null);
  const [isCommentsSidebarOpen, setIsCommentsSidebarOpen] = useState<boolean>(false);
  const [showCommentHighlights, setShowCommentHighlights] = useState<boolean>(true);

  // Right Panel Docking States (Characters, Locations, Comments)
  const [isCharacterSidebarDocked, setCharacterSidebarDockedState] = useState<boolean>(() => {
    return localStorage.getItem('chronicle_docked_characters') === 'true';
  });

  const [isLocationSidebarDocked, setLocationSidebarDockedState] = useState<boolean>(() => {
    return localStorage.getItem('chronicle_docked_locations') === 'true';
  });

  const [isCommentsSidebarDocked, setCommentsSidebarDockedState] = useState<boolean>(() => {
    return localStorage.getItem('chronicle_docked_comments') === 'true';
  });

  const setIsCharacterSidebarDocked = useCallback((dockedOrUpdater: boolean | ((prev: boolean) => boolean)) => {
    setCharacterSidebarDockedState(prev => {
      const next = typeof dockedOrUpdater === 'function' ? dockedOrUpdater(prev) : dockedOrUpdater;
      localStorage.setItem('chronicle_docked_characters', String(next));
      return next;
    });
  }, []);

  const setIsLocationSidebarDocked = useCallback((dockedOrUpdater: boolean | ((prev: boolean) => boolean)) => {
    setLocationSidebarDockedState(prev => {
      const next = typeof dockedOrUpdater === 'function' ? dockedOrUpdater(prev) : dockedOrUpdater;
      localStorage.setItem('chronicle_docked_locations', String(next));
      return next;
    });
  }, []);

  const setIsCommentsSidebarDocked = useCallback((dockedOrUpdater: boolean | ((prev: boolean) => boolean)) => {
    setCommentsSidebarDockedState(prev => {
      const next = typeof dockedOrUpdater === 'function' ? dockedOrUpdater(prev) : dockedOrUpdater;
      localStorage.setItem('chronicle_docked_comments', String(next));
      return next;
    });
  }, []);

  const [pendingUnsavedAction, setPendingUnsavedAction] = useState<PendingUnsavedAction | null>(null);
  const isDirtyRef = useRef<boolean>(isDirty);
  useEffect(() => {
    isDirtyRef.current = isDirty;
  }, [isDirty]);

  const activeChapterIdRef = useRef<string | null>(activeChapterId);
  useEffect(() => {
    activeChapterIdRef.current = activeChapterId;
  }, [activeChapterId]);

  const activeTimelineIdRef = useRef<string | null>(null);

  const activeCommentIdRef = useRef<string | null>(activeCommentId);
  useEffect(() => {
    activeCommentIdRef.current = activeCommentId;
  }, [activeCommentId]);

  const localFilePathRef = useRef<string | null>(localFilePath);
  useEffect(() => {
    localFilePathRef.current = localFilePath;
  }, [localFilePath]);

  const storageTargetRef = useRef<StorageTarget | null>(storageTarget);
  useEffect(() => {
    storageTargetRef.current = storageTarget;
  }, [storageTarget]);

  const cloudFileNameRef = useRef<string | null>(cloudFileName);
  useEffect(() => {
    cloudFileNameRef.current = cloudFileName;
  }, [cloudFileName]);

  const cloudHrefRef = useRef<string | null>(null);
  const cloudLastModifiedRef = useRef<string | null>(null);
  const cloudLastModifiedTimestampRef = useRef<number | null>(null);
  const cloudEtagRef = useRef<string | null>(null);
  const cloudSizeRef = useRef<number | null>(null);

  const webdavConfigRef = useRef<WebDavConfig | null>(webdavConfig);
  useEffect(() => {
    webdavConfigRef.current = webdavConfig;
  }, [webdavConfig]);

  const customCssRef = useRef<string>(customCss);
  useEffect(() => {
    customCssRef.current = customCss;
  }, [customCss]);

  const castPresenceDataRef = useRef<CastPresenceMatrix | null>(castPresenceData);
  useEffect(() => {
    castPresenceDataRef.current = castPresenceData;
  }, [castPresenceData]);

  const isPresenceCacheValidRef = useRef<boolean>(isPresenceCacheValid);
  useEffect(() => {
    isPresenceCacheValidRef.current = isPresenceCacheValid;
  }, [isPresenceCacheValid]);

  // Keep openFiles synchronously up to date for the active session
  useEffect(() => {
    const currentId = activeFileId;
    if (!currentId || !book) return;
    setOpenFiles(prev =>
      prev.map(s =>
        s.id === currentId
          ? {
            ...s,
            book,
            storageTarget,
            localFilePath,
            cloudFileName,
            cloudHref: cloudHrefRef.current,
            cloudLastModified: cloudLastModifiedRef.current,
            cloudLastModifiedTimestamp: cloudLastModifiedTimestampRef.current,
            cloudEtag: cloudEtagRef.current,
            cloudSize: cloudSizeRef.current,
            isDirty,
            activeChapterId,
            activeTimelineId: activeTimelineIdRef.current,
            activeCommentId,
            customCss,
            castPresenceData,
            isPresenceCacheValid,
            lastAutoSavedAt,
          }
          : s
      )
    );
  }, [
    book,
    storageTarget,
    localFilePath,
    cloudFileName,
    isDirty,
    activeChapterId,
    activeCommentId,
    customCss,
    castPresenceData,
    isPresenceCacheValid,
    lastAutoSavedAt,
    activeFileId,
  ]);

  // Keep stored desktop session chapter in sync whenever active chapter changes
  useEffect(() => {
    if (isTauri() && (localFilePath || (storageTarget === 'cloud' && cloudFileName)) && activeChapterId) {
      updateDesktopSessionChapter(activeChapterId);
    }
  }, [activeChapterId, localFilePath, storageTarget, cloudFileName]);

  // Window beforeunload protection: prompt before leaving/reloading if changes are unsaved
  useEffect(() => {
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (isTauri() && (localFilePathRef.current || (storageTargetRef.current === 'cloud' && cloudFileNameRef.current))) {
        updateDesktopSessionChapter(activeChapterIdRef.current);
      }
      if (isDirtyRef.current) {
        e.preventDefault();
        e.returnValue = '';
        return '';
      }
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, []);

  // Load all application settings from IndexedDB on startup
  useEffect(() => {
    async function initSettings() {
      try {
        const settings = await loadAllSettings();
        let activeThemes = settings.customThemes || [];
        if (settings.customThemes && Array.isArray(settings.customThemes)) {
          const sanitizedThemes = settings.customThemes.map(theme => {
            const effectiveSec = resolvePaletteSecondary(theme.starterId, theme.palette);
            if (theme.palette.accentSecondary !== effectiveSec) {
              return {
                ...theme,
                palette: {
                  ...theme.palette,
                  accentSecondary: effectiveSec,
                },
              };
            }
            return theme;
          });
          setCustomThemes(sanitizedThemes);
          activeThemes = sanitizedThemes;
        }
        setUiThemeState(settings.uiTheme);
        applyActiveTheme(settings.uiTheme, activeThemes);

        const loadedMinimalist = settings.minimalistMode;
        if (typeof loadedMinimalist === 'boolean') {
          setMinimalistModeState(loadedMinimalist);
          if (typeof document !== 'undefined') {
            document.documentElement.setAttribute('data-minimalist-mode', loadedMinimalist ? 'true' : 'false');
          }
        }

        if (settings.zenSettings) {
          setZenSettingsState(settings.zenSettings);
        }

        const todayStr = new Date().toISOString().split('T')[0];
        if (settings.todayWordsDate === todayStr && typeof settings.todayWordsCount === 'number') {
          setTodayWordsCount(settings.todayWordsCount);
        } else {
          saveSetting('todayWordsDate', todayStr);
          saveSetting('todayWordsCount', 0);
          setTodayWordsCount(0);
        }

        if (settings.webdavConfig) {
          setWebdavConfig(settings.webdavConfig);
          setIsWebDavConnected(settings.webdavConfig.connected ?? true);
        }

        setShowWelcomeOnStartupState(settings.showWelcomeOnStartup);
        showWelcomeOnStartupRef.current = settings.showWelcomeOnStartup;
        setIsWelcomeModalOpen(settings.showWelcomeOnStartup);

        if (settings.startupBehavior) {
          setStartupBehaviorState(settings.startupBehavior);
          startupBehaviorRef.current = settings.startupBehavior;
          if (settings.startupBehavior === 'library') {
            setIsLibraryOpen(true);
            setIsWelcomeModalOpen(false);
          }
        }

        if (typeof settings.autoSaveEnabled === 'boolean') {
          setAutoSaveEnabledState(settings.autoSaveEnabled);
        }
        if (typeof settings.autoSaveInterval === 'number') {
          setAutoSaveIntervalState(settings.autoSaveInterval);
        }

        setReaderThemeState(settings.readerTheme);
        if (settings.customPaperTone) {
          setCustomPaperToneState(settings.customPaperTone);
        }
        setReaderFontState(settings.readerFont);
        setReaderFontSizeState(settings.readerFontSize);
        setReaderLineHeightState(settings.readerLineHeight);
        setReaderMarginWidthState(settings.readerMarginWidth);
        if (typeof settings.editorWidth === 'number' && settings.editorWidth >= 600) {
          setEditorWidthState(settings.editorWidth);
        }
        if (settings.editorLayout === 'page' || settings.editorLayout === 'widescreen') {
          setEditorLayoutState(settings.editorLayout);
        }
        setViewModeState(settings.viewMode);
        setEditorSubModeState(settings.editorSubMode);

        try {
          if (typeof window !== 'undefined' && window.location && window.location.search) {
            const params = new URLSearchParams(window.location.search);
            const viewParam = params.get('view');
            const validViews: AppViewMode[] = ['reader', 'editor', 'toc', 'metadata', 'cover', 'styles', 'assets', 'inspector', 'timeline', 'cast-grid', 'characters', 'locations'];
            if (viewParam && validViews.includes(viewParam as AppViewMode)) {
              setViewModeState(viewParam as AppViewMode);
            }
            if (params.get('welcome') === 'false') {
              setIsWelcomeModalOpen(false);
            }
          }
        } catch {
          /* Ignore query param parsing error */
        }
        if (typeof settings.checkUpdatesOnStartup === 'boolean') {
          setCheckUpdatesOnStartupState(settings.checkUpdatesOnStartup);
        }
      } catch (err) {
        console.error('Failed to load settings from IndexedDB on startup:', err);
      }
    }
    initSettings();
  }, []);

  const updateWebDavConfig = useCallback(async (newConfig: WebDavConfig | null) => {
    if (newConfig) {
      await saveWebDavConfig(newConfig);
      await saveSetting('webdavConfig', newConfig);
      setWebdavConfig(newConfig);
      setIsWebDavConnected(true);
    } else {
      await deleteWebDavConfig();
      await saveSetting('webdavConfig', null);
      setWebdavConfig(null);
      setIsWebDavConnected(false);
    }
  }, []);

  // Keep bookRef synchronously up-to-date with book state
  useEffect(() => {
    bookRef.current = book;
  }, [book]);

  // Session-wide comment history cache to allow seamless resurrection during Undo (Ctrl+Z) / Redo
  const commentHistoryCacheRef = useRef<Map<string, AuthorComment>>(new Map());
  useEffect(() => {
    if (book?.writerData?.comments) {
      book.writerData.comments.forEach(c => {
        commentHistoryCacheRef.current.set(c.id, c);
      });
    }
  }, [book]);

  // Guarded setIsDirty: ignores dirty triggers occurring during save or download cooldown
  const setIsDirty = useCallback((dirty: boolean) => {
    if (dirty && isSavingRef.current) {
      return;
    }
    if (dirty) {
      setIsPresenceCacheValid(false);
    }
    setIsDirtyState(dirty);
  }, []);
  const [notification, setNotification] = useState<NotificationState | null>(null);
  const notificationTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const dismissNotification = useCallback(() => {
    if (notificationTimerRef.current) {
      clearTimeout(notificationTimerRef.current);
      notificationTimerRef.current = null;
    }
    setNotification(null);
  }, []);

  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(false);

  const toggleSidebar = useCallback(() => {
    setSidebarCollapsed(prev => !prev);
  }, []);

  const totalWordCount = useMemo(() => {
    if (!book) return 0;
    return book.chapters.reduce((acc, ch) => acc + (ch.wordCount || 0), 0);
  }, [book]);

  const totalReadingTimeMinutes = useMemo(() => {
    return Math.max(1, Math.round(totalWordCount / 220));
  }, [totalWordCount]);

  const todayWordsPersistTimerRef = useRef<NodeJS.Timeout | null>(null);

  // Track words written today incrementally (debounced persistence so rapid typing never blocks the UI thread)
  useEffect(() => {
    if (baselineBookWordsRef.current === null) {
      if (totalWordCount > 0) {
        baselineBookWordsRef.current = totalWordCount;
      }
      return;
    }
    if (totalWordCount > baselineBookWordsRef.current) {
      const diff = totalWordCount - baselineBookWordsRef.current;
      baselineBookWordsRef.current = totalWordCount;
      setTodayWordsCount(prev => {
        const next = prev + diff;
        if (todayWordsPersistTimerRef.current) {
          clearTimeout(todayWordsPersistTimerRef.current);
        }
        todayWordsPersistTimerRef.current = setTimeout(() => {
          const todayStr = new Date().toISOString().split('T')[0];
          saveSettings({
            todayWordsDate: todayStr,
            todayWordsCount: next,
          });
        }, 1500);
        return next;
      });
    } else if (totalWordCount < baselineBookWordsRef.current) {
      baselineBookWordsRef.current = totalWordCount;
    }
  }, [totalWordCount]);

  const setViewMode = useCallback((mode: AppViewMode) => {
    setViewModeState(mode);
    const parentPrimary = PRIMARY_MODE_MAP[mode] || 'write';
    if (parentPrimary === 'write') setLastWriteView(mode);
    else if (parentPrimary === 'knowledge-base') setLastKnowledgeBaseView(mode);
    else if (parentPrimary === 'publish') setLastPublishView(mode);
    saveSetting('viewMode', mode);
  }, []);

  const setPrimaryMode = useCallback(
    (mode: PrimaryAppMode) => {
      let targetView: AppViewMode;
      if (mode === 'write') targetView = lastWriteView;
      else if (mode === 'knowledge-base') targetView = lastKnowledgeBaseView;
      else if (mode === 'publish') targetView = lastPublishView;
      else targetView = PRIMARY_DEFAULT_VIEWS[mode] || 'editor';
      setViewMode(targetView);
    },
    [lastWriteView, lastKnowledgeBaseView, lastPublishView, setViewMode]
  );

  const setEditorSubMode = useCallback((subMode: EditorSubMode) => {
    setEditorSubModeState(subMode);
    saveSetting('editorSubMode', subMode);
  }, []);

  const setReaderTheme = useCallback((theme: ReaderTheme) => {
    setReaderThemeState(theme);
    updateStoredSettings({ readerTheme: theme });
    saveSetting('readerTheme', theme);
  }, []);

  // Sync custom paper tone CSS variables to documentElement
  useEffect(() => {
    const tone = customPaperTone || DEFAULT_CUSTOM_PAPER_TONE;
    if (typeof document !== 'undefined') {
      document.documentElement.style.setProperty('--custom-paper-color', tone.paperColor);
      document.documentElement.style.setProperty('--custom-text-color', tone.textColor);
      document.documentElement.style.setProperty('--custom-canvas-color', tone.canvasColor);
    }
  }, [customPaperTone]);

  const setCustomPaperTone = useCallback((toneUpdate: Partial<CustomPaperTone>) => {
    setCustomPaperToneState(prev => {
      const updated = { ...prev, ...toneUpdate };
      updateStoredSettings({ customPaperTone: updated });
      saveSetting('customPaperTone' as any, updated);
      if (typeof document !== 'undefined') {
        document.documentElement.style.setProperty('--custom-paper-color', updated.paperColor);
        document.documentElement.style.setProperty('--custom-text-color', updated.textColor);
        document.documentElement.style.setProperty('--custom-canvas-color', updated.canvasColor);
      }
      return updated;
    });
  }, []);

  const setReaderFont = useCallback((font: ReaderFont) => {
    setReaderFontState(font);
    updateStoredSettings({ readerFont: font });
    saveSetting('readerFont', font);
  }, []);

  const setReaderFontSize = useCallback((size: number) => {
    setReaderFontSizeState(size);
    updateStoredSettings({ readerFontSize: size });
    saveSetting('readerFontSize', size);
  }, []);

  const setReaderLineHeight = useCallback((h: number) => {
    setReaderLineHeightState(h);
    updateStoredSettings({ readerLineHeight: h });
    saveSetting('readerLineHeight', h);
  }, []);

  const setReaderMarginWidth = useCallback((w: number) => {
    setReaderMarginWidthState(w);
    updateStoredSettings({ readerMarginWidth: w });
    saveSetting('readerMarginWidth', w);
  }, []);

  const setEditorWidth = useCallback((w: number) => {
    setEditorWidthState(w);
    const layout = w > 950 ? 'widescreen' : 'page';
    setEditorLayoutState(layout);
    updateStoredSettings({ editorWidth: w, editorLayout: layout });
    saveSettings({ editorWidth: w, editorLayout: layout });
  }, []);

  const setEditorLayout = useCallback((layout: 'page' | 'widescreen') => {
    setEditorLayoutState(layout);
    updateStoredSettings({ editorLayout: layout });
    saveSetting('editorLayout', layout);
  }, []);

  const showNotification = useCallback(
    (
      type: 'success' | 'error' | 'info' | 'update',
      message: string,
      action?: NotificationAction,
      duration: number = 4000,
      title?: string
    ) => {
      if (notificationTimerRef.current) {
        clearTimeout(notificationTimerRef.current);
      }
      setNotification({ type, message, action, title });
      if (duration > 0) {
        notificationTimerRef.current = setTimeout(() => {
          setNotification(null);
          notificationTimerRef.current = null;
        }, duration);
      }
    },
    []
  );

  // Automatic background update check on startup
  useEffect(() => {
    if (checkUpdatesOnStartup) {
      const timer = setTimeout(() => {
        checkForUpdates(false).then(res => {
          if (res.hasUpdate) {
            setIsUpdateAvailable(true);
            setLatestRelease(res);
            showNotification(
              'update',
              `A new version of Chronicle (${res.latestVersion}) is available!`,
              {
                label: 'View Update',
                onClick: () => openSettings('updates'),
              },
              10000,
              'New Release Available'
            );
          }
        }).catch(err => {
          console.warn('Background update check failed:', err);
        });
      }, 2500);
      return () => clearTimeout(timer);
    }
  }, [checkUpdatesOnStartup, showNotification, openSettings]);

  const setMinimalistMode = useCallback(
    (val: boolean | ((prev: boolean) => boolean)) => {
      setMinimalistModeState(prev => {
        const next = typeof val === 'function' ? val(prev) : val;
        if (typeof document !== 'undefined') {
          document.documentElement.setAttribute('data-minimalist-mode', next ? 'true' : 'false');
        }
        saveSetting('minimalistMode', next);
        showNotification('info', next ? 'Minimalist Mode enabled (Alt+M to exit)' : 'Studio Mode restored');
        return next;
      });
    },
    [showNotification]
  );

  const toggleMinimalistMode = useCallback(() => {
    setMinimalistMode(prev => !prev);
  }, [setMinimalistMode]);

  const setZenMode = useCallback(
    (val: boolean | ((prev: boolean) => boolean)) => {
      setIsZenModeState(prev => {
        const next = typeof val === 'function' ? val(prev) : val;
        if (typeof document !== 'undefined') {
          document.documentElement.setAttribute('data-zen-mode', next ? 'true' : 'false');
          document.documentElement.setAttribute('data-zen-hide-comments', (next && zenSettings.hideComments) ? 'true' : 'false');
        }
        showNotification('info', next ? 'Zen Mode engaged (Press Esc to exit)' : 'Exited Zen Mode');
        return next;
      });
    },
    [showNotification, zenSettings.hideComments]
  );

  const toggleZenMode = useCallback(() => {
    setZenMode(prev => !prev);
  }, [setZenMode]);

  const updateZenSettings = useCallback(
    (partial: Partial<ZenModeSettings>) => {
      setZenSettingsState(prev => {
        const next = { ...prev, ...partial };
        saveSetting('zenSettings', next);
        if (typeof document !== 'undefined') {
          document.documentElement.setAttribute('data-zen-hide-comments', (isZenMode && next.hideComments) ? 'true' : 'false');
          const dimOpacity = ((next.focusDimOpacity ?? 35) / 100).toFixed(2);
          document.documentElement.style.setProperty('--zen-dim-opacity', dimOpacity);
        }
        return next;
      });
    },
    [isZenMode]
  );

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.setAttribute('data-zen-mode', isZenMode ? 'true' : 'false');
      document.documentElement.setAttribute('data-zen-hide-comments', (isZenMode && zenSettings.hideComments) ? 'true' : 'false');
      const dimOpacity = ((zenSettings.focusDimOpacity ?? 35) / 100).toFixed(2);
      document.documentElement.style.setProperty('--zen-dim-opacity', dimOpacity);
    }
  }, [isZenMode, zenSettings.hideComments, zenSettings.focusDimOpacity]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Alt+M / Option+M toggles Minimalist Mode
      if (e.altKey && isKeyMatch(e, 'm', 'KeyM')) {
        e.preventDefault();
        toggleMinimalistMode();
      }
      // Alt+Z / Option+Z toggles Zen Mode
      if (e.altKey && isKeyMatch(e, 'z', 'KeyZ')) {
        e.preventDefault();
        toggleZenMode();
      }
      // Esc exits Zen Mode if active
      if (e.key === 'Escape' && isZenMode) {
        e.preventDefault();
        setZenMode(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [toggleMinimalistMode, toggleZenMode, isZenMode, setZenMode]);

  const runCastPresenceAnalysis = useCallback(
    async (force: boolean = false): Promise<CastPresenceMatrix | null> => {
      const currentBook = bookRef.current;
      if (!currentBook) return null;
      if (!force && isPresenceCacheValid && castPresenceData) {
        return castPresenceData;
      }
      setIsPresenceAnalyzing(true);
      setPresenceProgress({
        current: 0,
        total: currentBook.chapters.length,
        chapterTitle: 'Initializing manuscript analysis...',
        percent: 0,
      });

      try {
        const matrix = await analyzeCastPresence(currentBook, progress => {
          setPresenceProgress(progress);
        });
        setCastPresenceData(matrix);
        setIsPresenceCacheValid(true);
        return matrix;
      } catch (err) {
        console.error('Cast presence analysis failed:', err);
        showNotification('error', 'Failed to analyze cast presence in manuscript');
        return null;
      } finally {
        setIsPresenceAnalyzing(false);
        setPresenceProgress(null);
      }
    },
    [isPresenceCacheValid, castPresenceData, showNotification]
  );

  // Helper to extract CSS from loaded book
  const extractCssFromBook = useCallback((loadedBook: EpubBook): string => {
    const cssAsset = loadedBook.assets?.find(a => a.mediaType?.includes('css'));
    if (cssAsset && cssAsset.data) {
      const decoded = new TextDecoder('utf-8').decode(cssAsset.data);
      setCustomCss(decoded);
      customCssRef.current = decoded;
      return decoded;
    }
    if (loadedBook.rawFiles) {
      for (const [path, bytes] of loadedBook.rawFiles.entries()) {
        if (path.toLowerCase().endsWith('.css') && bytes) {
          const decoded = new TextDecoder('utf-8').decode(bytes);
          setCustomCss(decoded);
          customCssRef.current = decoded;
          return decoded;
        }
      }
    }
    const defaultCss = CSS_PRESETS[0].css;
    setCustomCss(defaultCss);
    customCssRef.current = defaultCss;
    return defaultCss;
  }, []);

  const createSessionFromBook = useCallback(
    (
      newBook: EpubBook,
      target: StorageTarget | null = null,
      localPath: string | null = null,
      cloudName: string | null = null,
      dirty: boolean = false,
      chapterId?: string | null,
      cssText?: string,
      cloudMeta?: {
        href?: string | null;
        lastModified?: string | null;
        lastModifiedTimestamp?: number | null;
        etag?: string | null;
        size?: number | null;
      }
    ): OpenFileSession => {
      const sessionId = `session_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
      const bookSessId = `book_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
      let extractedCss = cssText;
      if (extractedCss === undefined) {
        const cssAsset = newBook.assets?.find(a => a.mediaType?.includes('css'));
        if (cssAsset && cssAsset.data) {
          extractedCss = new TextDecoder('utf-8').decode(cssAsset.data);
        } else if (newBook.rawFiles) {
          for (const [path, bytes] of newBook.rawFiles.entries()) {
            if (path.toLowerCase().endsWith('.css') && bytes) {
              extractedCss = new TextDecoder('utf-8').decode(bytes);
              break;
            }
          }
        }
        if (!extractedCss) {
          extractedCss = CSS_PRESETS[0].css;
        }
      }

      const targetChapterId = (chapterId && newBook.chapters.some(c => c.id === chapterId))
        ? chapterId
        : (newBook.chapters[0]?.id || null);

      return {
        id: sessionId,
        book: newBook,
        bookSessionId: bookSessId,
        storageTarget: target,
        localFilePath: localPath,
        cloudFileName: cloudName,
        cloudHref: cloudMeta?.href || (target === 'cloud' ? cloudName : null),
        cloudLastModified: cloudMeta?.lastModified || null,
        cloudLastModifiedTimestamp: cloudMeta?.lastModifiedTimestamp || null,
        cloudEtag: cloudMeta?.etag || null,
        cloudSize: cloudMeta?.size || null,
        isDirty: dirty,
        activeChapterId: targetChapterId,
        activeTimelineId: newBook.writerData?.timelines?.[0]?.id || null,
        activeCommentId: null,
        customCss: extractedCss,
        lastAutoSavedAt: null,
        castPresenceData: null,
        isPresenceCacheValid: false,
      };
    },
    []
  );

  const flushCurrentEditorContent = useCallback(() => {
    let currentBook = bookRef.current;
    if (!currentBook || typeof document === 'undefined') return currentBook;

    const activeEl = document.activeElement;
    if (activeEl && activeEl.classList.contains('wysiwyg-content')) {
      const domContent = (activeEl as HTMLElement).innerHTML;
      const currentActiveCh = currentBook.chapters.find(c => c.id === activeChapterIdRef.current) || currentBook.chapters[0];
      if (currentActiveCh && currentActiveCh.content !== domContent) {
        const updatedOriginalXhtml = wrapInXhtml(
          restoreAssetUrls(domContent, currentActiveCh.fullPath, currentBook.assets),
          currentActiveCh.title
        );
        const updatedChapters = currentBook.chapters.map(c =>
          c.id === currentActiveCh.id
            ? {
              ...c,
              content: domContent,
              originalXhtml: updatedOriginalXhtml,
              wordCount: calculateWordCount(domContent),
            }
            : c
        );
        currentBook = {
          ...currentBook,
          chapters: updatedChapters,
        };
        bookRef.current = currentBook;
        setBook(currentBook);
      }
    }
    return currentBook;
  }, []);

  const switchOpenFile = useCallback(
    (fileId: string) => {
      if (fileId === activeFileIdRef.current) return;
      const currentBook = flushCurrentEditorContent();
      const currentId = activeFileIdRef.current;

      // Update current session in openFiles before switching
      let updatedFiles = openFilesRef.current;
      if (currentId && currentBook) {
        updatedFiles = updatedFiles.map(s =>
          s.id === currentId
            ? {
              ...s,
              book: currentBook,
              storageTarget: storageTargetRef.current,
              localFilePath: localFilePathRef.current,
              cloudFileName: cloudFileNameRef.current,
              cloudHref: cloudHrefRef.current,
              cloudLastModified: cloudLastModifiedRef.current,
              cloudLastModifiedTimestamp: cloudLastModifiedTimestampRef.current,
              cloudEtag: cloudEtagRef.current,
              cloudSize: cloudSizeRef.current,
              isDirty: isDirtyRef.current,
              activeChapterId: activeChapterIdRef.current,
              activeTimelineId: activeTimelineIdRef.current,
              activeCommentId: activeCommentIdRef.current,
              customCss: customCssRef.current,
              castPresenceData: castPresenceDataRef.current,
              isPresenceCacheValid: isPresenceCacheValidRef.current,
            }
            : s
        );
        openFilesRef.current = updatedFiles;
        setOpenFiles(updatedFiles);
      }

      const target = updatedFiles.find(s => s.id === fileId);
      if (!target) return;

      setActiveFileId(target.id);
      activeFileIdRef.current = target.id;

      bookRef.current = target.book;
      setBook(target.book);
      setBookSessionId(target.bookSessionId);

      storageTargetRef.current = target.storageTarget;
      setStorageTarget(target.storageTarget);

      localFilePathRef.current = target.localFilePath;
      setLocalFilePath(target.localFilePath);

      cloudFileNameRef.current = target.cloudFileName;
      setCloudFileName(target.cloudFileName);

      cloudHrefRef.current = target.cloudHref || target.cloudFileName;
      cloudLastModifiedRef.current = target.cloudLastModified || null;
      cloudLastModifiedTimestampRef.current = target.cloudLastModifiedTimestamp || null;
      cloudEtagRef.current = target.cloudEtag || null;
      cloudSizeRef.current = target.cloudSize || null;

      isDirtyRef.current = target.isDirty;
      setIsDirtyState(target.isDirty);

      const targetChapter = (target.activeChapterId && target.book.chapters.some(c => c.id === target.activeChapterId))
        ? target.activeChapterId
        : (target.book.chapters[0]?.id || null);
      activeChapterIdRef.current = targetChapter;
      setActiveChapterId(targetChapter);

      activeTimelineIdRef.current = target.activeTimelineId;
      setActiveTimelineId(target.activeTimelineId);

      activeCommentIdRef.current = target.activeCommentId;
      setActiveCommentId(target.activeCommentId);

      customCssRef.current = target.customCss;
      setCustomCss(target.customCss);

      setLastAutoSavedAt(target.lastAutoSavedAt);

      castPresenceDataRef.current = target.castPresenceData;
      setCastPresenceData(target.castPresenceData);

      isPresenceCacheValidRef.current = target.isPresenceCacheValid;
      setIsPresenceCacheValid(target.isPresenceCacheValid);

      if (isTauri()) {
        if (target.storageTarget === 'local' && target.localFilePath) {
          saveDesktopSession(target.localFilePath, targetChapter);
        } else if (target.storageTarget === 'cloud' && target.cloudFileName) {
          saveCloudDesktopSession(target.cloudHref || target.cloudFileName, target.cloudFileName, targetChapter);
        }
      }

      showNotification('info', `Switched to "${target.book.metadata.title || 'Untitled Manuscript'}"`);
    },
    [flushCurrentEditorContent, showNotification]
  );

  // Load sample book on initial startup
  useEffect(() => {
    async function init() {
      // On desktop, if a previous session exists (local or cloud), do not load sample book
      const session = getDesktopSession();
      if (isTauri() && session && (session.filePath || session.target === 'cloud' || session.cloudFileName || session.cloudHref)) {
        return;
      }
      try {
        setIsLoading(true);
        const settings = await loadAllSettings();
        if (settings.startupBehavior === 'library') {
          setIsLibraryOpen(true);
          setIsWelcomeModalOpen(false);
          setIsLoading(false);
          return;
        }
        const activeLang = settings.language || (typeof navigator !== 'undefined' && navigator.language?.toLowerCase().startsWith('pt') ? 'pt-BR' : 'en');
        const sample = await createSampleEpubBook(activeLang);
        const sampleSession = createSessionFromBook(sample, null, null, null, false);
        openFilesRef.current = [sampleSession];
        setOpenFiles([sampleSession]);
        setActiveFileId(sampleSession.id);
        activeFileIdRef.current = sampleSession.id;

        setBook(sample);
        bookRef.current = sample;
        setBookSessionId(sampleSession.bookSessionId);
        extractCssFromBook(sample);
        if (sample.chapters.length > 0) {
          setActiveChapterId(sample.chapters[0].id);
          activeChapterIdRef.current = sample.chapters[0].id;
        }
      } catch (err) {
        console.error('Failed to load initial demo book:', err);
      } finally {
        setIsLoading(false);
      }
    }
    init();
  }, [createSessionFromBook, extractCssFromBook]);

  const loadSampleBook = useCallback(
    async (_force: boolean = false) => {
      // Check if sample book is already open in openFiles
      const existingSample = openFilesRef.current.find(
        s => !s.localFilePath && !s.cloudFileName && s.book.metadata.title?.includes('Alice')
      );
      if (existingSample) {
        switchOpenFile(existingSample.id);
        showNotification('info', t('notifications.loadedSampleBook'));
        return;
      }

      try {
        setIsLoading(true);
        const settings = await loadAllSettings();
        const activeLang = settings.language || (typeof navigator !== 'undefined' && navigator.language?.toLowerCase().startsWith('pt') ? 'pt-BR' : 'en');
        const sample = await createSampleEpubBook(activeLang);

        const newSession = createSessionFromBook(sample, null, null, null, false);
        const nextFiles = [...openFilesRef.current, newSession];
        openFilesRef.current = nextFiles;
        setOpenFiles(nextFiles);

        setActiveFileId(newSession.id);
        activeFileIdRef.current = newSession.id;

        bookRef.current = sample;
        setBook(sample);
        setBookSessionId(newSession.bookSessionId);
        extractCssFromBook(sample);
        if (sample.chapters.length > 0) {
          setActiveChapterId(sample.chapters[0].id);
          activeChapterIdRef.current = sample.chapters[0].id;
        }
        setStorageTarget(null);
        storageTargetRef.current = null;
        setLocalFilePath(null);
        localFilePathRef.current = null;
        setCloudFileName(null);
        cloudFileNameRef.current = null;
        setCastPresenceData(null);
        castPresenceDataRef.current = null;
        setIsPresenceCacheValid(false);
        isPresenceCacheValidRef.current = false;
        setIsDirty(false);
        isDirtyRef.current = false;

        showNotification('success', t('notifications.loadedSampleBook'));
      } catch (err) {
        console.error(err);
        showNotification('error', t('notifications.failedLoadSampleBook'));
      } finally {
        setIsLoading(false);
      }
    },
    [createSessionFromBook, extractCssFromBook, setIsDirty, showNotification, switchOpenFile, t]
  );

  const createNewBook = useCallback(
    async (title?: string, author?: string, _force: boolean = false) => {
      const settings = await loadAllSettings();
      const activeLang = settings.language || (typeof navigator !== 'undefined' && navigator.language?.toLowerCase().startsWith('pt') ? 'pt-BR' : 'en');
      const defaultTitle = t('welcome.defaultTitle');
      const defaultAuthor = t('welcome.defaultAuthor');
      const finalTitle = title || defaultTitle;
      const finalAuthor = author || defaultAuthor;

      try {
        setIsLoading(true);
        const newBook = await createNewBlankEpubBook(finalTitle, finalAuthor, activeLang);

        const newSession = createSessionFromBook(newBook, null, null, null, true);
        const nextFiles = [...openFilesRef.current, newSession];
        openFilesRef.current = nextFiles;
        setOpenFiles(nextFiles);

        setActiveFileId(newSession.id);
        activeFileIdRef.current = newSession.id;

        bookRef.current = newBook;
        setBook(newBook);
        setBookSessionId(newSession.bookSessionId);
        extractCssFromBook(newBook);
        if (newBook.chapters.length > 0) {
          setActiveChapterId(newBook.chapters[0].id);
          activeChapterIdRef.current = newBook.chapters[0].id;
        }
        setStorageTarget(null);
        storageTargetRef.current = null;
        setLocalFilePath(null);
        localFilePathRef.current = null;
        setCloudFileName(null);
        cloudFileNameRef.current = null;
        setCastPresenceData(null);
        castPresenceDataRef.current = null;
        setIsPresenceCacheValid(false);
        isPresenceCacheValidRef.current = false;
        setIsDirty(true);
        isDirtyRef.current = true;
        setViewModeState('editor');

        showNotification('success', t('notifications.createdNewManuscript', { title: finalTitle }));
      } catch (err: any) {
        console.error(err);
        showNotification('error', t('notifications.failedCreateManuscript', { error: err?.message || 'Error' }));
      } finally {
        setIsLoading(false);
      }
    },
    [createSessionFromBook, extractCssFromBook, setIsDirty, showNotification, t]
  );

  const closeOpenFile = useCallback(
    async (fileId: string, force: boolean = false) => {
      const target = openFilesRef.current.find(s => s.id === fileId);
      if (!target) return;

      if (target.isDirty && !force) {
        setPendingUnsavedAction({
          actionType: 'close',
          title: 'Close Manuscript',
          description: `Closing "${target.book.metadata.title || 'Untitled Manuscript'}" will discard any unsaved edits in this manuscript.`,
          targetName: target.book.metadata.title || 'Untitled Manuscript',
          onProceed: () => closeOpenFile(fileId, true),
        });
        return;
      }

      const remaining = openFilesRef.current.filter(s => s.id !== fileId);

      // Revoke asset blob URLs belonging solely to the closed session
      if (!remaining.some(s => s.book === target.book)) {
        for (const asset of target.book.assets) {
          if (asset.blobUrl && asset.blobUrl.startsWith('blob:')) {
            try {
              URL.revokeObjectURL(asset.blobUrl);
            } catch {
              /* ignore */
            }
          }
        }
      }

      if (remaining.length === 0) {
        // Last file closed: create a new blank manuscript
        await createNewBook(undefined, undefined, true);
        return;
      }

      setOpenFiles(remaining);
      openFilesRef.current = remaining;

      if (fileId === activeFileIdRef.current) {
        // Switch to adjacent file
        const targetIdx = openFilesRef.current.findIndex(s => s.id === fileId);
        const nextIdx = Math.max(0, targetIdx - 1);
        const nextSession = remaining[nextIdx] || remaining[0];
        if (nextSession) {
          setActiveFileId(nextSession.id);
          activeFileIdRef.current = nextSession.id;

          bookRef.current = nextSession.book;
          setBook(nextSession.book);
          setBookSessionId(nextSession.bookSessionId);

          storageTargetRef.current = nextSession.storageTarget;
          setStorageTarget(nextSession.storageTarget);

          localFilePathRef.current = nextSession.localFilePath;
          setLocalFilePath(nextSession.localFilePath);

          cloudFileNameRef.current = nextSession.cloudFileName;
          setCloudFileName(nextSession.cloudFileName);

          cloudHrefRef.current = nextSession.cloudHref || nextSession.cloudFileName;
          cloudLastModifiedRef.current = nextSession.cloudLastModified || null;
          cloudLastModifiedTimestampRef.current = nextSession.cloudLastModifiedTimestamp || null;
          cloudEtagRef.current = nextSession.cloudEtag || null;
          cloudSizeRef.current = nextSession.cloudSize || null;

          isDirtyRef.current = nextSession.isDirty;
          setIsDirtyState(nextSession.isDirty);

          const targetChapter = (nextSession.activeChapterId && nextSession.book.chapters.some(c => c.id === nextSession.activeChapterId))
            ? nextSession.activeChapterId
            : (nextSession.book.chapters[0]?.id || null);
          activeChapterIdRef.current = targetChapter;
          setActiveChapterId(targetChapter);

          activeTimelineIdRef.current = nextSession.activeTimelineId;
          setActiveTimelineId(nextSession.activeTimelineId);

          activeCommentIdRef.current = nextSession.activeCommentId;
          setActiveCommentId(nextSession.activeCommentId);

          customCssRef.current = nextSession.customCss;
          setCustomCss(nextSession.customCss);

          setLastAutoSavedAt(nextSession.lastAutoSavedAt);

          castPresenceDataRef.current = nextSession.castPresenceData;
          setCastPresenceData(nextSession.castPresenceData);

          isPresenceCacheValidRef.current = nextSession.isPresenceCacheValid;
          setIsPresenceCacheValid(nextSession.isPresenceCacheValid);

          if (isTauri()) {
            if (nextSession.storageTarget === 'local' && nextSession.localFilePath) {
              saveDesktopSession(nextSession.localFilePath, targetChapter);
            } else if (nextSession.storageTarget === 'cloud' && nextSession.cloudFileName) {
              saveCloudDesktopSession(nextSession.cloudHref || nextSession.cloudFileName, nextSession.cloudFileName, targetChapter);
            }
          }
        }
      }
      showNotification('info', `Closed "${target.book.metadata.title || 'Untitled Manuscript'}"`);
    },
    [createNewBook, showNotification]
  );

  const loadAnyFile = useCallback(
    async (file: File, _force: boolean = false) => {
      const nativePath = (file as any).path as string | undefined;

      // Check if already open
      if (nativePath) {
        const existing = openFilesRef.current.find(s => s.localFilePath === nativePath);
        if (existing) {
          switchOpenFile(existing.id);
          showNotification('info', `Switched to open manuscript "${existing.book.metadata.title}"`);
          return;
        }
      }

      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('epub-file-opening'));
      }
      try {
        setIsLoading(true);
        const buffer = await file.arrayBuffer();

        if (isChronicleProjectFile(file)) {
          const projectBook = await parseChronicleProject(buffer, file.name);
          const newSession = createSessionFromBook(
            projectBook,
            'local',
            nativePath || null,
            null,
            false,
            projectBook.chapters[0]?.id || null
          );
          const nextFiles = [...openFilesRef.current, newSession];
          openFilesRef.current = nextFiles;
          setOpenFiles(nextFiles);

          setActiveFileId(newSession.id);
          activeFileIdRef.current = newSession.id;

          bookRef.current = projectBook;
          setBook(projectBook);
          setBookSessionId(newSession.bookSessionId);
          extractCssFromBook(projectBook);
          if (projectBook.chapters.length > 0) {
            setActiveChapterId(projectBook.chapters[0].id);
            activeChapterIdRef.current = projectBook.chapters[0].id;
          }
          setStorageTarget('local');
          storageTargetRef.current = 'local';
          setLocalFilePath(nativePath || null);
          localFilePathRef.current = nativePath || null;
          setCloudFileName(null);
          cloudFileNameRef.current = null;
          setCastPresenceData(null);
          castPresenceDataRef.current = null;
          setIsPresenceCacheValid(false);
          isPresenceCacheValidRef.current = false;
          setIsDirty(false);
          isDirtyRef.current = false;
          if (isTauri() && nativePath) {
            saveDesktopSession(nativePath, projectBook.chapters[0]?.id || null);
          }
          recordToLibrary(projectBook, 'local', nativePath || null, null, null, 'chronicle');
          showNotification('success', `Opened Chronicle "${projectBook.metadata.title}" successfully!`);
        } else if (isMarkdownFile(file) || isDocxFile(file)) {
          const isDocx = isDocxFile(file);
          const importedBook = isDocx
            ? await parseDocxToBook(buffer, file.name)
            : await parseMarkdownToBook(await file.text(), file.name);
          const extRe = isDocx ? /\.docx$/i : /\.(md|markdown|mdown|mkd)$/i;
          const chroniclePath = nativePath ? nativePath.replace(extRe, '.chronicle') : null;
          const sidecarExists =
            isTauri() && chroniclePath ? await checkLocalFileExists(chroniclePath) : false;

          // Keep localFilePath null until explicit Save so auto-save never overwrites an existing .chronicle sidecar
          const newSession = createSessionFromBook(
            importedBook,
            'local',
            null,
            null,
            true,
            importedBook.chapters[0]?.id || null
          );
          const nextFiles = [...openFilesRef.current, newSession];
          openFilesRef.current = nextFiles;
          setOpenFiles(nextFiles);

          setActiveFileId(newSession.id);
          activeFileIdRef.current = newSession.id;

          bookRef.current = importedBook;
          setBook(importedBook);
          setBookSessionId(newSession.bookSessionId);
          extractCssFromBook(importedBook);
          if (importedBook.chapters.length > 0) {
            setActiveChapterId(importedBook.chapters[0].id);
            activeChapterIdRef.current = importedBook.chapters[0].id;
          }
          setStorageTarget('local');
          storageTargetRef.current = 'local';
          setLocalFilePath(null);
          localFilePathRef.current = null;
          setCloudFileName(null);
          cloudFileNameRef.current = null;
          setCastPresenceData(null);
          castPresenceDataRef.current = null;
          setIsPresenceCacheValid(false);
          isPresenceCacheValidRef.current = false;
          setIsDirty(true);
          isDirtyRef.current = true;
          setViewModeState('editor');
          try {
            if (isTauri() && nativePath) {
              saveDesktopSession(nativePath, importedBook.chapters[0]?.id || null);
            }
            recordToLibrary(
              importedBook,
              'local',
              nativePath || null,
              null,
              null,
              isDocx ? 'docx' : 'markdown'
            );
          } catch (persistErr) {
            console.warn('[Chronicle] Non-fatal post-import persistence error:', persistErr);
          }
          showNotification(
            'success',
            sidecarExists
              ? `Imported ${isDocx ? 'DOCX' : 'Markdown'} "${importedBook.metadata.title}" (${importedBook.chapters.length} chapter${
                  importedBook.chapters.length === 1 ? '' : 's'
                }). An existing .chronicle file was found nearby—use Save to pick a destination without overwriting it.`
              : `Imported ${isDocx ? 'DOCX' : 'Markdown'} "${importedBook.metadata.title}" (${importedBook.chapters.length} chapter${
                  importedBook.chapters.length === 1 ? '' : 's'
                })! Ready to edit and save as .chronicle`
          );
        } else {
          const parsed = await parseEpub(buffer, file.name);
          const chroniclePath = nativePath ? nativePath.replace(/\.epub$/i, '.chronicle') : null;
          const newSession = createSessionFromBook(
            parsed,
            'local',
            chroniclePath,
            null,
            false,
            parsed.chapters[0]?.id || null
          );
          const nextFiles = [...openFilesRef.current, newSession];
          openFilesRef.current = nextFiles;
          setOpenFiles(nextFiles);

          setActiveFileId(newSession.id);
          activeFileIdRef.current = newSession.id;

          bookRef.current = parsed;
          setBook(parsed);
          setBookSessionId(newSession.bookSessionId);
          extractCssFromBook(parsed);
          if (parsed.chapters.length > 0) {
            setActiveChapterId(parsed.chapters[0].id);
            activeChapterIdRef.current = parsed.chapters[0].id;
          }
          setStorageTarget('local');
          storageTargetRef.current = 'local';
          setLocalFilePath(chroniclePath);
          localFilePathRef.current = chroniclePath;
          setCloudFileName(null);
          cloudFileNameRef.current = null;
          setCastPresenceData(null);
          castPresenceDataRef.current = null;
          setIsPresenceCacheValid(false);
          isPresenceCacheValidRef.current = false;
          setIsDirty(false);
          isDirtyRef.current = false;
          if (isTauri() && chroniclePath) {
            saveDesktopSession(chroniclePath, parsed.chapters[0]?.id || null);
          }
          recordToLibrary(parsed, 'local', chroniclePath, null, null, 'epub');
          showNotification('success', `Imported EPUB "${parsed.metadata.title}" successfully!`);
        }
      } catch (err: any) {
        console.error(err);
        showNotification('error', `Failed to open file: ${err?.message || 'Unknown error'}`);
      } finally {
        setIsLoading(false);
      }
    },
    [createSessionFromBook, extractCssFromBook, setIsDirty, showNotification, switchOpenFile]
  );

  const openLocalDocument = useCallback(
    async (
      targetPath?: string,
      _force: boolean = false,
      initialChapterId?: string | null,
      isRestore: boolean = false
    ) => {
      let filePath = targetPath;
      if (!filePath) {
        if (isTauri()) {
          const picked = await pickFileToOpen();
          if (!picked) {
            setIsLoading(false);
            return;
          }
          filePath = picked;
        } else {
          setIsLoading(false);
          return;
        }
      }

      // Check if this file is already open in openFiles
      const existing = openFilesRef.current.find(s => s.localFilePath === filePath);
      if (existing) {
        switchOpenFile(existing.id);
        showNotification('info', `Switched to open manuscript "${existing.book.metadata.title}"`);
        setIsLoading(false);
        return;
      }

      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('epub-file-opening'));
      }

      try {
        setIsLoading(true);
        const uint8 = await readLocalBinaryFile(filePath);
        const fileName = filePath.split(/[\\/]/).pop() || 'manuscript';
        const lower = fileName.toLowerCase();

        if (lower.endsWith('.chronicle')) {
          const projectBook = await parseChronicleProject(uint8.buffer as ArrayBuffer, fileName);
          const targetChapterId = (initialChapterId && projectBook.chapters.some(c => c.id === initialChapterId))
            ? initialChapterId
            : (projectBook.chapters[0]?.id || null);

          const newSession = createSessionFromBook(
            projectBook,
            'local',
            filePath,
            null,
            false,
            targetChapterId
          );
          const nextFiles = [...openFilesRef.current, newSession];
          openFilesRef.current = nextFiles;
          setOpenFiles(nextFiles);

          setActiveFileId(newSession.id);
          activeFileIdRef.current = newSession.id;

          bookRef.current = projectBook;
          setBook(projectBook);
          setBookSessionId(newSession.bookSessionId);
          extractCssFromBook(projectBook);
          if (targetChapterId) {
            setActiveChapterId(targetChapterId);
            activeChapterIdRef.current = targetChapterId;
          }
          setStorageTarget('local');
          storageTargetRef.current = 'local';
          setLocalFilePath(filePath);
          localFilePathRef.current = filePath;
          setCloudFileName(null);
          cloudFileNameRef.current = null;
          setCastPresenceData(null);
          castPresenceDataRef.current = null;
          setIsPresenceCacheValid(false);
          isPresenceCacheValidRef.current = false;
          setIsDirtyState(false);
          isDirtyRef.current = false;
          if (isTauri()) {
            saveDesktopSession(filePath, targetChapterId);
          }
          recordToLibrary(projectBook, 'local', filePath, null, null, 'chronicle');
          if (isRestore) {
            setViewModeState('editor');
            const ch = projectBook.chapters.find(c => c.id === targetChapterId);
            const chTitle = ch?.title ? ` at "${ch.title}"` : '';
            showNotification('info', `Resumed "${projectBook.metadata.title}"${chTitle}`);
          } else {
            showNotification('success', `Opened Chronicle "${projectBook.metadata.title}" successfully!`);
          }
        } else if (isMarkdownFile(fileName) || isDocxFile(fileName)) {
          const isDocx = isDocxFile(fileName);
          const importedBook = isDocx
            ? await parseDocxToBook(uint8, fileName)
            : await parseMarkdownToBook(new TextDecoder().decode(uint8), fileName);
          const targetChapterId = (initialChapterId && importedBook.chapters.some(c => c.id === initialChapterId))
            ? initialChapterId
            : (importedBook.chapters[0]?.id || null);
          const extRe = isDocx ? /\.docx$/i : /\.(md|markdown|mdown|mkd)$/i;
          const chroniclePath = filePath.replace(extRe, '.chronicle');
          const sidecarExists =
            isTauri() && chroniclePath ? await checkLocalFileExists(chroniclePath) : false;

          // Keep localFilePath null until explicit Save so auto-save never overwrites an existing .chronicle sidecar
          const newSession = createSessionFromBook(
            importedBook,
            'local',
            null,
            null,
            true,
            targetChapterId
          );
          const nextFiles = [...openFilesRef.current, newSession];
          openFilesRef.current = nextFiles;
          setOpenFiles(nextFiles);

          setActiveFileId(newSession.id);
          activeFileIdRef.current = newSession.id;

          bookRef.current = importedBook;
          setBook(importedBook);
          setBookSessionId(newSession.bookSessionId);
          extractCssFromBook(importedBook);
          if (targetChapterId) {
            setActiveChapterId(targetChapterId);
            activeChapterIdRef.current = targetChapterId;
          }
          setStorageTarget('local');
          storageTargetRef.current = 'local';
          setLocalFilePath(null);
          localFilePathRef.current = null;
          setCloudFileName(null);
          cloudFileNameRef.current = null;
          setCastPresenceData(null);
          castPresenceDataRef.current = null;
          setIsPresenceCacheValid(false);
          isPresenceCacheValidRef.current = false;
          setIsDirty(true);
          isDirtyRef.current = true;
          setViewModeState('editor');
          try {
            if (isTauri()) {
              saveDesktopSession(filePath, targetChapterId);
            }
            recordToLibrary(
              importedBook,
              'local',
              filePath,
              null,
              null,
              isDocx ? 'docx' : 'markdown'
            );
          } catch (persistErr) {
            console.warn('[Chronicle] Non-fatal post-import persistence error:', persistErr);
          }
          if (isRestore) {
            const ch = importedBook.chapters.find(c => c.id === targetChapterId);
            const chTitle = ch?.title ? ` at "${ch.title}"` : '';
            showNotification('info', `Re-opened unsaved import "${importedBook.metadata.title}"${chTitle}`);
          } else {
            showNotification(
              'success',
              sidecarExists
                ? `Imported ${isDocx ? 'DOCX' : 'Markdown'} "${importedBook.metadata.title}" (${importedBook.chapters.length} chapter${
                    importedBook.chapters.length === 1 ? '' : 's'
                  }). An existing .chronicle file was found nearby—use Save to choose a destination without overwriting it.`
                : `Imported ${isDocx ? 'DOCX' : 'Markdown'} "${importedBook.metadata.title}" (${importedBook.chapters.length} chapter${
                    importedBook.chapters.length === 1 ? '' : 's'
                  })! Ready to edit and save as .chronicle`
            );
          }
        } else {
          const parsed = await parseEpub(uint8.buffer as ArrayBuffer, fileName);
          const targetChapterId = (initialChapterId && parsed.chapters.some(c => c.id === initialChapterId))
            ? initialChapterId
            : (parsed.chapters[0]?.id || null);
          const chroniclePath = filePath.replace(/\.epub$/i, '.chronicle');

          const newSession = createSessionFromBook(
            parsed,
            'local',
            chroniclePath,
            null,
            false,
            targetChapterId
          );
          const nextFiles = [...openFilesRef.current, newSession];
          openFilesRef.current = nextFiles;
          setOpenFiles(nextFiles);

          setActiveFileId(newSession.id);
          activeFileIdRef.current = newSession.id;

          bookRef.current = parsed;
          setBook(parsed);
          setBookSessionId(newSession.bookSessionId);
          extractCssFromBook(parsed);
          if (targetChapterId) {
            setActiveChapterId(targetChapterId);
            activeChapterIdRef.current = targetChapterId;
          }
          setStorageTarget('local');
          storageTargetRef.current = 'local';
          setLocalFilePath(chroniclePath);
          localFilePathRef.current = chroniclePath;
          setCloudFileName(null);
          cloudFileNameRef.current = null;
          setCastPresenceData(null);
          castPresenceDataRef.current = null;
          setIsPresenceCacheValid(false);
          isPresenceCacheValidRef.current = false;
          setIsDirtyState(false);
          isDirtyRef.current = false;
          if (isTauri()) {
            saveDesktopSession(filePath, targetChapterId);
          }
          recordToLibrary(parsed, 'local', chroniclePath, null, null, 'epub');
          if (isRestore) {
            setViewModeState('editor');
            const ch = parsed.chapters.find(c => c.id === targetChapterId);
            const chTitle = ch?.title ? ` at "${ch.title}"` : '';
            showNotification('info', `Resumed "${parsed.metadata.title}"${chTitle}`);
          } else {
            showNotification('success', `Imported EPUB "${parsed.metadata.title}" successfully!`);
          }
        }
      } catch (err: any) {
        console.error(err);
        if (isRestore) {
          clearDesktopSession();
          if (showWelcomeOnStartupRef.current) {
            setIsWelcomeModalOpen(true);
          }
        }
        showNotification('error', `Failed to open file: ${err?.message || 'Unknown error'}`);
      } finally {
        setIsLoading(false);
      }
    },
    [createSessionFromBook, extractCssFromBook, showNotification, switchOpenFile]
  );

  const openLocalDocumentRef = useRef(openLocalDocument);
  useEffect(() => {
    openLocalDocumentRef.current = openLocalDocument;
  }, [openLocalDocument]);


  const loadEpubFile = loadAnyFile;

  const activeChapter = book?.chapters.find(c => c.id === activeChapterId) || book?.chapters[0] || null;

  const updateChapterContent = useCallback(
    (chapterId: string, newContent: string) => {
      const currentBook = bookRef.current;
      if (!currentBook) return;

      const targetChapter = currentBook.chapters.find(c => c.id === chapterId);
      if (!targetChapter) return;

      const currentComments = currentBook.writerData?.comments || [];
      const currentChapterComments = currentComments.filter(c => c.chapterId === chapterId);

      let processedContent = newContent;
      let updatedComments = currentComments;
      let commentsChanged = false;

      if (currentChapterComments.length > 0 || newContent.includes('data-comment-id')) {
        const {
          cleanedHtml,
          survivingCommentIds,
          removedCommentIds,
          resurrectedComments,
          updatedSnippets,
        } = reconcileChapterComments(newContent, currentChapterComments);

        processedContent = cleanedHtml;

        if (
          removedCommentIds.size > 0 ||
          resurrectedComments.length > 0 ||
          Object.keys(updatedSnippets).length > 0
        ) {
          commentsChanged = true;

          // 1. Keep surviving comments and update snippets
          let nextComments = currentComments
            .filter(c => c.chapterId !== chapterId || survivingCommentIds.has(c.id))
            .map(c => {
              if (c.chapterId === chapterId && updatedSnippets[c.id]) {
                const updated = { ...c, selectedText: updatedSnippets[c.id] };
                commentHistoryCacheRef.current.set(c.id, updated);
                return updated;
              }
              return c;
            });

          // 2. Resurrect any restored comments (e.g. from Ctrl+Z / Redo)
          if (resurrectedComments.length > 0) {
            const restoredList: AuthorComment[] = [];
            resurrectedComments.forEach(res => {
              const cached = commentHistoryCacheRef.current.get(res.id);
              if (cached) {
                const restored: AuthorComment = {
                  ...cached,
                  chapterId,
                  selectedText: res.selectedText || cached.selectedText,
                  color: res.color || cached.color,
                };
                commentHistoryCacheRef.current.set(res.id, restored);
                restoredList.push(restored);
              } else {
                const fallback: AuthorComment = {
                  id: res.id,
                  chapterId,
                  selectedText: res.selectedText || '',
                  comment: '',
                  color: res.color || DEFAULT_HIGHLIGHT_COLOR,
                  createdAt: new Date().toISOString(),
                };
                commentHistoryCacheRef.current.set(res.id, fallback);
                restoredList.push(fallback);
              }
            });

            nextComments = [...nextComments, ...restoredList];
          }

          updatedComments = nextComments;

          if (activeCommentId && removedCommentIds.has(activeCommentId)) {
            setActiveCommentId(null);
          }
        }
      }

      // Strict equality check: if content is identical and comments haven't changed, do not mark dirty or trigger re-render
      if (targetChapter.content === processedContent && !commentsChanged) {
        return;
      }

      // Defer originalXhtml construction (which invokes restoreAssetUrls & DOMParser)
      // to saving/exporting time so live typing in the WYSIWYG editor remains completely unblocked and fast.
      const updatedChapters = currentBook.chapters.map(c =>
        c.id === chapterId
          ? {
            ...c,
            content: processedContent,
            wordCount: calculateWordCount(processedContent),
          }
          : c
      );

      const updatedBook: EpubBook = {
        ...currentBook,
        chapters: updatedChapters,
        writerData: {
          ...currentBook.writerData,
          comments: updatedComments,
        },
      };

      bookRef.current = updatedBook;
      setBook(updatedBook);
      setIsDirty(true);
    },
    [activeCommentId, setIsDirty]
  );

  const updateChapterTitle = useCallback(
    (chapterId: string, newTitle: string) => {
      const currentBook = bookRef.current;
      if (!currentBook) return;
      const cleanTitle = newTitle.trim() || 'Untitled Chapter';

      const currentChapter = currentBook.chapters.find(c => c.id === chapterId);
      if (currentChapter && currentChapter.title === cleanTitle) {
        return;
      }

      function updateTocItemTitle(items: EpubTocItem[]): EpubTocItem[] {
        return items.map(item => ({
          ...item,
          title: item.chapterId === chapterId || item.id === chapterId ? cleanTitle : item.title,
          children: item.children ? updateTocItemTitle(item.children) : undefined,
        }));
      }

      const updatedChapters = currentBook.chapters.map(c =>
        c.id === chapterId ? { ...c, title: cleanTitle } : c
      );
      const updatedToc = updateTocItemTitle(currentBook.toc);

      const updatedBook = {
        ...currentBook,
        chapters: updatedChapters,
        toc: updatedToc,
      };

      bookRef.current = updatedBook;
      setBook(updatedBook);
      setIsDirty(true);
      showNotification('success', `Renamed chapter to "${cleanTitle}"`);
    },
    [setIsDirty, showNotification]
  );

  const reorderChapters = useCallback(
    (fromIndex: number, toIndex: number) => {
      const currentBook = bookRef.current;
      if (!currentBook) return;
      if (fromIndex === toIndex) return;
      if (fromIndex < 0 || fromIndex >= currentBook.chapters.length || toIndex < 0 || toIndex >= currentBook.chapters.length) return;

      const newChapters = [...currentBook.chapters];
      const [moved] = newChapters.splice(fromIndex, 1);
      newChapters.splice(toIndex, 0, moved);
      newChapters.forEach((ch, idx) => {
        ch.order = idx;
      });

      // Update spine according to new chapter order
      const newSpine = newChapters.map(c => ({ idref: c.id }));

      const updatedBook: EpubBook = {
        ...currentBook,
        chapters: newChapters,
        spine: newSpine,
      };

      bookRef.current = updatedBook;
      setBook(updatedBook);
      setIsDirty(true);
    },
    [setIsDirty]
  );

  const createFolder = useCallback(
    (name?: string, parentId?: string | null, targetIndex?: number): string => {
      const currentBook = bookRef.current;
      if (!currentBook) return '';
      const folderId = `folder_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
      const cleanName = (name || 'New Section').trim();
      const currentFolders = currentBook.folders || [];

      const newFolder: ProjectFolder = {
        id: folderId,
        name: cleanName,
        parentId: parentId || null,
        order: typeof targetIndex === 'number'
          ? targetIndex
          : currentFolders.filter(f => (f.parentId || null) === (parentId || null)).length,
        isExpanded: true,
      };

      const updatedFolders = [...currentFolders, newFolder];
      const tree = buildBinderTree(updatedFolders, currentBook.chapters);
      const { chapters: finalChapters, folders: finalFolders } = flattenBinderTree(tree);

      const updatedBook: EpubBook = {
        ...currentBook,
        folders: finalFolders,
        chapters: finalChapters,
      };

      bookRef.current = updatedBook;
      setBook(updatedBook);
      setIsDirty(true);
      showNotification('success', `Created folder "${cleanName}"`);
      return folderId;
    },
    [setIsDirty, showNotification]
  );

  const updateFolder = useCallback(
    (folderId: string, updates: Partial<ProjectFolder>) => {
      const currentBook = bookRef.current;
      if (!currentBook) return;
      const currentFolders = currentBook.folders || [];
      const exists = currentFolders.some(f => f.id === folderId);
      if (!exists) return;

      const updatedFolders = currentFolders.map(f =>
        f.id === folderId ? { ...f, ...updates } : f
      );

      const updatedBook: EpubBook = {
        ...currentBook,
        folders: updatedFolders,
      };

      bookRef.current = updatedBook;
      setBook(updatedBook);
      setIsDirty(true);
    },
    [setIsDirty]
  );

  const deleteFolder = useCallback(
    (folderId: string, deleteChapters: boolean = false) => {
      const currentBook = bookRef.current;
      if (!currentBook) return;
      const targetFolder = (currentBook.folders || []).find(f => f.id === folderId);
      if (!targetFolder) return;

      const { updatedFolders, updatedChapters, deletedChapterIds } = deleteFolderFromTree(
        currentBook.folders || [],
        currentBook.chapters,
        folderId,
        deleteChapters
      );

      let nextActiveId = activeChapterId;
      if (deletedChapterIds.includes(activeChapterId || '')) {
        nextActiveId = updatedChapters[0]?.id || null;
        setActiveChapterId(nextActiveId);
      }

      let updatedSpine = currentBook.spine;
      let updatedManifest = currentBook.manifest;
      let updatedToc = currentBook.toc;
      let updatedComments = currentBook.writerData?.comments || [];

      if (deletedChapterIds.length > 0) {
        const deletedSet = new Set(deletedChapterIds);
        updatedSpine = currentBook.spine.filter(s => !deletedSet.has(s.idref));
        updatedManifest = { ...currentBook.manifest };
        deletedChapterIds.forEach(id => {
          delete updatedManifest[id];
        });
        function removeDeletedFromToc(items: EpubTocItem[]): EpubTocItem[] {
          return items
            .filter(i => !deletedSet.has(i.chapterId || '') && !deletedSet.has(i.id))
            .map(i => ({
              ...i,
              children: i.children ? removeDeletedFromToc(i.children) : undefined,
            }));
        }
        updatedToc = removeDeletedFromToc(currentBook.toc);
        updatedComments = updatedComments.filter(c => !deletedSet.has(c.chapterId));
      }

      const updatedBook: EpubBook = {
        ...currentBook,
        folders: updatedFolders,
        chapters: updatedChapters,
        spine: updatedSpine,
        manifest: updatedManifest,
        toc: updatedToc,
        writerData: {
          ...currentBook.writerData,
          comments: updatedComments,
        },
      };

      bookRef.current = updatedBook;
      setBook(updatedBook);
      setIsDirty(true);
      showNotification('info', `Deleted folder "${targetFolder.name}"`);
    },
    [activeChapterId, setIsDirty, showNotification]
  );

  const toggleFolderExpanded = useCallback((folderId: string) => {
    const currentBook = bookRef.current;
    if (!currentBook) return;
    const currentFolders = currentBook.folders || [];
    const updatedFolders = currentFolders.map(f =>
      f.id === folderId ? { ...f, isExpanded: f.isExpanded === false } : f
    );
    const updatedBook: EpubBook = {
      ...currentBook,
      folders: updatedFolders,
    };
    bookRef.current = updatedBook;
    setBook(updatedBook);
  }, []);

  const reorderBinderItem = useCallback(
    (
      sourceId: string,
      sourceType: 'folder' | 'chapter',
      targetId: string,
      targetType: 'folder' | 'chapter',
      position: 'before' | 'after' | 'inside'
    ) => {
      const currentBook = bookRef.current;
      if (!currentBook) return;

      const { updatedFolders, updatedChapters } = moveBinderItem(
        currentBook.folders || [],
        currentBook.chapters,
        sourceId,
        sourceType,
        targetId,
        targetType,
        position
      );

      const newSpine = updatedChapters.map(c => ({ idref: c.id }));

      const updatedBook: EpubBook = {
        ...currentBook,
        folders: updatedFolders,
        chapters: updatedChapters,
        spine: newSpine,
      };

      bookRef.current = updatedBook;
      setBook(updatedBook);
      setIsDirty(true);
    },
    [setIsDirty]
  );

  const moveItemToRootEnd = useCallback(
    (sourceId: string, sourceType: 'folder' | 'chapter') => {
      const currentBook = bookRef.current;
      if (!currentBook) return;

      const { updatedFolders, updatedChapters } = moveItemToEndOfRoot(
        currentBook.folders || [],
        currentBook.chapters,
        sourceId,
        sourceType
      );

      const newSpine = updatedChapters.map(c => ({ idref: c.id }));

      const updatedBook: EpubBook = {
        ...currentBook,
        folders: updatedFolders,
        chapters: updatedChapters,
        spine: newSpine,
      };

      bookRef.current = updatedBook;
      setBook(updatedBook);
      setIsDirty(true);
    },
    [setIsDirty]
  );

  const deleteChapter = useCallback(
    (chapterId: string) => {
      const currentBook = bookRef.current || book;
      if (!currentBook) return;
      if (currentBook.chapters.length <= 1) {
        showNotification('error', 'Cannot delete the only chapter in the book.');
        return;
      }

      const deletedChapter = currentBook.chapters.find(c => c.id === chapterId);
      const newChapters = currentBook.chapters
        .filter(c => c.id !== chapterId)
        .map((ch, idx) => ({ ...ch, order: idx }));

      const newSpine = currentBook.spine.filter(s => s.idref !== chapterId);
      const newManifest = { ...currentBook.manifest };
      delete newManifest[chapterId];

      function removeTocItem(items: EpubTocItem[]): EpubTocItem[] {
        return items
          .filter(i => i.chapterId !== chapterId && i.id !== chapterId)
          .map(i => ({
            ...i,
            children: i.children ? removeTocItem(i.children) : undefined,
          }));
      }
      const newToc = removeTocItem(currentBook.toc);

      const currentComments = currentBook.writerData?.comments || [];
      const filteredComments = currentComments.filter(c => c.chapterId !== chapterId);

      const updatedBook: EpubBook = {
        ...currentBook,
        chapters: newChapters,
        spine: newSpine,
        manifest: newManifest,
        toc: newToc,
        writerData: {
          ...currentBook.writerData,
          comments: filteredComments,
        },
      };

      bookRef.current = updatedBook;
      setBook(updatedBook);

      let nextActiveId = activeChapterIdRef.current;
      if (activeChapterIdRef.current === chapterId || activeChapterId === chapterId) {
        nextActiveId = newChapters[0]?.id || null;
        setActiveChapterId(nextActiveId);
        activeChapterIdRef.current = nextActiveId;
      }

      const currentFileId = activeFileIdRef.current;
      if (currentFileId) {
        const updatedSessions = openFilesRef.current.map(s =>
          s.id === currentFileId
            ? {
              ...s,
              book: updatedBook,
              activeChapterId: nextActiveId,
              isDirty: true,
            }
            : s
        );
        openFilesRef.current = updatedSessions;
        setOpenFiles(updatedSessions);
      }

      setIsDirty(true);
      isDirtyRef.current = true;
      showNotification('info', `Deleted chapter "${deletedChapter?.title || 'Chapter'}"`);
    },
    [book, activeChapterId, setIsDirty, showNotification]
  );

  const addBlankChapter = useCallback(
    (title: string = 'New Chapter', insertAfterChapterId?: string, folderId?: string | null) => {
      const currentBook = bookRef.current;
      if (!currentBook) return;
      const timestamp = Date.now().toString(36);
      const newId = `chapter_${timestamp}`;
      const baseDir = currentBook.chapters[0] ? getDirectory(currentBook.chapters[0].href) : 'Text/';
      const ext = currentBook.chapters[0]?.href.endsWith('.html') ? '.html' : '.xhtml';
      const newHref = `${baseDir}chapter_${timestamp}${ext}`;
      const newFullPath = currentBook.chapters[0]
        ? `${getDirectory(currentBook.chapters[0].fullPath)}chapter_${timestamp}${ext}`
        : `OEBPS/${newHref}`;

      const initialContent = '<p></p>';
      const fullXhtml = wrapInXhtml(initialContent, title);

      let targetFolderId: string | null = null;
      if (folderId !== undefined) {
        targetFolderId = folderId;
      } else if (insertAfterChapterId) {
        const prevCh = currentBook.chapters.find(c => c.id === insertAfterChapterId);
        targetFolderId = prevCh?.folderId || null;
      }

      const newChapter: EpubChapter = {
        id: newId,
        href: newHref,
        fullPath: newFullPath,
        title,
        content: initialContent,
        originalXhtml: fullXhtml,
        order: currentBook.chapters.length,
        wordCount: calculateWordCount(initialContent),
        folderId: targetFolderId,
      };

      const newManifestItem: EpubManifestItem = {
        id: newId,
        href: newHref,
        fullPath: newFullPath,
        mediaType: 'application/xhtml+xml',
      };

      let insertIdx = currentBook.chapters.length;
      if (insertAfterChapterId) {
        const foundIdx = currentBook.chapters.findIndex(c => c.id === insertAfterChapterId);
        if (foundIdx !== -1) insertIdx = foundIdx + 1;
      }

      const updatedChapters = [...currentBook.chapters];
      updatedChapters.splice(insertIdx, 0, newChapter);
      updatedChapters.forEach((c, i) => {
        c.order = i;
      });

      const updatedSpine = [...currentBook.spine];
      updatedSpine.splice(insertIdx, 0, { idref: newId });

      const newTocItem: EpubTocItem = {
        id: `toc-${newId}`,
        title,
        href: newHref,
        chapterId: newId,
        level: 1,
      };

      const updatedBook: EpubBook = {
        ...currentBook,
        chapters: updatedChapters,
        spine: updatedSpine,
        manifest: { ...currentBook.manifest, [newId]: newManifestItem },
        toc: [...currentBook.toc, newTocItem],
      };

      bookRef.current = updatedBook;
      setBook(updatedBook);

      setActiveChapterId(newId);
      setIsDirty(true);
      showNotification('success', `Created new chapter "${title}"`);
    },
    [setIsDirty, showNotification]
  );

  const splitCurrentChapter = useCallback(
    (part1: string, part2: string, newTitle: string) => {
      if (!book || !activeChapterId) return;
      try {
        const result = splitChapter(book, activeChapterId, part1, part2, newTitle);
        setBook(result.updatedBook);
        setActiveChapterId(result.newChapterId);
        setIsDirty(true);
        showNotification('success', `Split into new chapter "${newTitle}"!`);
      } catch (err: any) {
        console.error(err);
        showNotification('error', `Could not split chapter: ${err?.message || 'Error'}`);
      }
    },
    [book, activeChapterId, setIsDirty, showNotification]
  );

  const splitAtHeading = useCallback(
    (chapterId: string, headingIndex: number, newTitle?: string) => {
      if (!book) return;
      try {
        const result = splitChapterAtHeadingIndex(book, chapterId, headingIndex, newTitle);
        setBook(result.updatedBook);
        setActiveChapterId(result.newChapterId);
        setIsDirty(true);
        showNotification('success', `Created new chapter at heading!`);
      } catch (err: any) {
        console.error(err);
        showNotification('error', `Could not split at heading: ${err?.message || 'Error'}`);
      }
    },
    [book, setIsDirty, showNotification]
  );

  const splitAtTextMarker = useCallback(
    (chapterId: string, textMarker: string, newTitle?: string) => {
      if (!book) return;
      try {
        const result = splitChapterAtText(book, chapterId, textMarker, newTitle || 'New Chapter');
        setBook(result.updatedBook);
        setActiveChapterId(result.newChapterId);
        setIsDirty(true);
        showNotification('success', `Split chapter at selected text!`);
      } catch (err: any) {
        console.error(err);
        showNotification('error', `Could not split at selection: ${err?.message || 'Error'}`);
      }
    },
    [book, setIsDirty, showNotification]
  );

  const updateMetadata = useCallback(
    (updates: Partial<EpubMetadata>, suppressNotification: boolean = false) => {
      const currentBook = bookRef.current;
      if (!currentBook) return;

      const newTitle = updates.title !== undefined ? updates.title : currentBook.metadata.title;
      const newAuthor = updates.creator !== undefined ? updates.creator : currentBook.metadata.creator;
      const titleChanged = updates.title !== undefined && updates.title !== currentBook.metadata.title;
      const authorChanged = updates.creator !== undefined && updates.creator !== currentBook.metadata.creator;

      let updatedBook: EpubBook = {
        ...currentBook,
        metadata: { ...currentBook.metadata, ...updates },
      };

      // If the cover was not previously customized by the user and title/author changed,
      // automatically update the cover SVG to match the new title and author.
      if ((titleChanged || authorChanged) && isDefaultCover(currentBook)) {
        try {
          const newSvg = createDefaultCoverSvg(newTitle, newAuthor, updatedBook.metadata.language);
          const svgBytes = new TextEncoder().encode(newSvg);
          const blobUrl = URL.createObjectURL(new Blob([svgBytes], { type: 'image/svg+xml' }));

          const coverId = currentBook.coverManifestId || 'cover-image';
          const existingCoverAsset = currentBook.assets.find(
            a => a.id === coverId || a.href.toLowerCase().includes('cover')
          );
          const coverHref = existingCoverAsset ? existingCoverAsset.href : 'Images/cover.svg';
          const coverFullPath = existingCoverAsset
            ? existingCoverAsset.fullPath
            : currentBook.opfDir
              ? `${currentBook.opfDir}${coverHref}`
              : `OEBPS/${coverHref}`;

          const updatedCoverAsset: EpubAsset = {
            id: coverId,
            href: coverHref,
            fullPath: coverFullPath,
            mediaType: 'image/svg+xml',
            size: svgBytes.length,
            blobUrl,
            data: svgBytes,
          };

          const updatedAssets = currentBook.assets.filter(a => a.id !== coverId && a.fullPath !== coverFullPath);
          updatedAssets.push(updatedCoverAsset);

          const updatedRawFiles = new Map(currentBook.rawFiles);
          updatedRawFiles.set(coverFullPath, svgBytes);

          const existingManifestItem = currentBook.manifest[coverId];
          const updatedManifestItem: EpubManifestItem = {
            ...(existingManifestItem || {}),
            id: coverId,
            href: coverHref,
            fullPath: coverFullPath,
            mediaType: 'image/svg+xml',
            properties: 'cover-image',
          };

          updatedBook = {
            ...updatedBook,
            coverManifestId: coverId,
            coverImageUrl: blobUrl,
            coverMediaType: 'image/svg+xml',
            coverCustomized: false,
            manifest: {
              ...updatedBook.manifest,
              [coverId]: updatedManifestItem,
            },
            assets: updatedAssets,
            rawFiles: updatedRawFiles,
            writerData: {
              ...updatedBook.writerData,
              coverCustomized: false,
            },
          };

          // Update library thumbnail if tracked
          if (storageTargetRef.current === 'cloud') {
            recordToLibrary(updatedBook, 'cloud', null, cloudHrefRef.current, cloudFileNameRef.current);
          } else if (storageTargetRef.current === 'local' && localFilePathRef.current) {
            recordToLibrary(updatedBook, 'local', localFilePathRef.current);
          }
        } catch (coverErr) {
          console.warn('[EpubContext] Failed to auto-update default cover SVG:', coverErr);
        }
      }

      bookRef.current = updatedBook;
      setBook(updatedBook);

      const currentFileId = activeFileIdRef.current;
      if (currentFileId) {
        const updatedSessions = openFilesRef.current.map(s =>
          s.id === currentFileId
            ? {
                ...s,
                book: updatedBook,
                isDirty: true,
              }
            : s
        );
        openFilesRef.current = updatedSessions;
        setOpenFiles(updatedSessions);
      }

      setIsDirty(true);
      if (!suppressNotification) {
        showNotification('success', 'Updated book metadata');
      }
    },
    [setIsDirty, showNotification, recordToLibrary]
  );

  const updateToc = useCallback(
    (newToc: EpubTocItem[]) => {
      const currentBook = bookRef.current;
      if (!currentBook) return;

      const updatedBook = {
        ...currentBook,
        toc: newToc,
      };

      bookRef.current = updatedBook;
      setBook(updatedBook);
      setIsDirty(true);
    },
    [setIsDirty]
  );

  const updateCoverImage = useCallback(
    async (fileOrBlob: File | Blob, mediaType?: string) => {
      const currentBook = bookRef.current;
      if (!currentBook) return;
      try {
        const buffer = await fileOrBlob.arrayBuffer();
        const bytes = new Uint8Array(buffer);
        const resolvedMediaType = mediaType || (fileOrBlob instanceof File ? fileOrBlob.type : 'image/jpeg') || 'image/jpeg';
        const ext = resolvedMediaType.includes('png') ? 'png' : resolvedMediaType.includes('svg') ? 'svg' : 'jpg';

        const coverId = currentBook.coverManifestId || 'cover-image';
        const coverHref = `Images/cover.${ext}`;
        const coverFullPath = currentBook.opfDir ? `${currentBook.opfDir}${coverHref}` : `OEBPS/${coverHref}`;
        const blobUrl = URL.createObjectURL(new Blob([bytes], { type: resolvedMediaType }));

        const newManifestItem: EpubManifestItem = {
          id: coverId,
          href: coverHref,
          fullPath: coverFullPath,
          mediaType: resolvedMediaType,
          properties: 'cover-image',
        };

        const updatedAssets = currentBook.assets.filter(a => a.id !== coverId && a.fullPath !== coverFullPath);
        updatedAssets.push({
          id: coverId,
          href: coverHref,
          fullPath: coverFullPath,
          mediaType: resolvedMediaType,
          size: bytes.length,
          blobUrl,
          data: bytes,
        });

        const updatedRawFiles = new Map(currentBook.rawFiles);
        updatedRawFiles.set(coverFullPath, bytes);

        const updatedBook: EpubBook = {
          ...currentBook,
          coverManifestId: coverId,
          coverImageUrl: blobUrl,
          coverMediaType: resolvedMediaType,
          coverCustomized: true,
          manifest: { ...currentBook.manifest, [coverId]: newManifestItem },
          assets: updatedAssets,
          rawFiles: updatedRawFiles,
          writerData: {
            ...currentBook.writerData,
            coverCustomized: true,
          },
        };

        bookRef.current = updatedBook;
        setBook(updatedBook);

        const currentFileId = activeFileIdRef.current;
        if (currentFileId) {
          const updatedSessions = openFilesRef.current.map(s =>
            s.id === currentFileId
              ? {
                  ...s,
                  book: updatedBook,
                  isDirty: true,
                }
              : s
          );
          openFilesRef.current = updatedSessions;
          setOpenFiles(updatedSessions);
        }

        setIsDirty(true);
        showNotification('success', 'Cover image updated successfully!');

        if (storageTargetRef.current === 'cloud') {
          recordToLibrary(updatedBook, 'cloud', null, cloudHrefRef.current, cloudFileNameRef.current);
        } else if (storageTargetRef.current === 'local' && localFilePathRef.current) {
          recordToLibrary(updatedBook, 'local', localFilePathRef.current);
        }
      } catch (err: any) {
        console.error(err);
        showNotification('error', `Failed to update cover image: ${err?.message || 'Error'}`);
      }
    },
    [setIsDirty, showNotification, recordToLibrary]
  );

  const generateCustomCover = useCallback(
    async (svgString: string) => {
      const blob = new Blob([svgString], { type: 'image/svg+xml' });
      await updateCoverImage(blob, 'image/svg+xml');
    },
    [updateCoverImage]
  );

  const resetToDefaultCover = useCallback(async () => {
    const currentBook = bookRef.current;
    if (!currentBook) return;

    try {
      const newSvg = createDefaultCoverSvg(
        currentBook.metadata.title,
        currentBook.metadata.creator,
        currentBook.metadata.language
      );
      const svgBytes = new TextEncoder().encode(newSvg);
      const blobUrl = URL.createObjectURL(new Blob([svgBytes], { type: 'image/svg+xml' }));

      const coverId = currentBook.coverManifestId || 'cover-image';
      const coverHref = 'Images/cover.svg';
      const coverFullPath = currentBook.opfDir ? `${currentBook.opfDir}${coverHref}` : `OEBPS/${coverHref}`;

      const newManifestItem: EpubManifestItem = {
        id: coverId,
        href: coverHref,
        fullPath: coverFullPath,
        mediaType: 'image/svg+xml',
        properties: 'cover-image',
      };

      const updatedAssets = currentBook.assets.filter(a => a.id !== coverId && a.fullPath !== coverFullPath);
      updatedAssets.push({
        id: coverId,
        href: coverHref,
        fullPath: coverFullPath,
        mediaType: 'image/svg+xml',
        size: svgBytes.length,
        blobUrl,
        data: svgBytes,
      });

      const updatedRawFiles = new Map(currentBook.rawFiles);
      updatedRawFiles.set(coverFullPath, svgBytes);

      const updatedBook: EpubBook = {
        ...currentBook,
        coverManifestId: coverId,
        coverImageUrl: blobUrl,
        coverMediaType: 'image/svg+xml',
        coverCustomized: false,
        manifest: { ...currentBook.manifest, [coverId]: newManifestItem },
        assets: updatedAssets,
        rawFiles: updatedRawFiles,
        writerData: {
          ...currentBook.writerData,
          coverCustomized: false,
        },
      };

      bookRef.current = updatedBook;
      setBook(updatedBook);

      const currentFileId = activeFileIdRef.current;
      if (currentFileId) {
        const updatedSessions = openFilesRef.current.map(s =>
          s.id === currentFileId ? { ...s, book: updatedBook, isDirty: true } : s
        );
        openFilesRef.current = updatedSessions;
        setOpenFiles(updatedSessions);
      }

      setIsDirty(true);
      showNotification('success', 'Reset cover to default template');

      if (storageTargetRef.current === 'cloud') {
        recordToLibrary(updatedBook, 'cloud', null, cloudHrefRef.current, cloudFileNameRef.current);
      } else if (storageTargetRef.current === 'local' && localFilePathRef.current) {
        recordToLibrary(updatedBook, 'local', localFilePathRef.current);
      }
    } catch (err: any) {
      console.error(err);
      showNotification('error', `Failed to reset cover: ${err?.message || 'Error'}`);
    }
  }, [setIsDirty, showNotification, recordToLibrary]);

  const loadFromCloud = useCallback(
    async (
      href: string,
      filename: string,
      force: boolean = false,
      relativePath?: string,
      restoreChapterId?: string | null,
      isRestore: boolean = false
    ) => {
      const storedPath = relativePath || filename;

      // Check if already open (unless force reload is requested)
      const existing = openFilesRef.current.find(
        s => s.storageTarget === 'cloud' && (s.cloudFileName === storedPath || (s.cloudHref && s.cloudHref === href))
      );
      if (!force && existing) {
        switchOpenFile(existing.id);
        showNotification('info', `Switched to open cloud manuscript "${existing.book.metadata.title}"`);
        setIsLoading(false);
        return;
      }

      const activeConfig = webdavConfigRef.current || (await loadAllSettings()).webdavConfig;
      if (!activeConfig) {
        setIsLoading(false);
        showNotification('error', 'WebDAV configuration not found.');
        return;
      }
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('epub-file-opening'));
      }
      try {
        setIsLoading(true);

        // Fetch remote file metadata for change tracking and caching
        let remoteMeta: WebDavFileMetadata | null = null;
        try {
          remoteMeta = await getFileMetadata(activeConfig, href);
        } catch (err) {
          console.warn('[WebDAV] Could not retrieve file metadata:', err);
        }

        // When force reloading an already-open manuscript, make sure the cloud version is actually newer before replacing
        if (!isRestore && existing) {
          const isSessionDirty = existing.isDirty || (activeFileIdRef.current === existing.id && isDirtyRef.current);
          const hasLocalTimestamp = existing.cloudLastModifiedTimestamp;
          const hasRemoteTimestamp = remoteMeta?.lastModifiedTimestamp;

          if (hasRemoteTimestamp && hasLocalTimestamp && hasRemoteTimestamp <= hasLocalTimestamp + 1000) {
            // The cloud file is not newer than our local open manuscript
            if (isSessionDirty) {
              switchOpenFile(existing.id);
              showNotification('info', t('notifications.cloudLocalIsNewer') || 'Current opened manuscript has newer or unsaved local changes.');
              setIsLoading(false);
              return;
            }
          }
        }

        const cloudMeta = {
          href,
          lastModified: remoteMeta?.lastModified || null,
          lastModifiedTimestamp: remoteMeta?.lastModifiedTimestamp || Date.now(),
          etag: remoteMeta?.etag || null,
          size: remoteMeta?.size || null,
        };

        const blob = await downloadFile(activeConfig, href);
        const buffer = await blob.arrayBuffer();
        const hrefClean = href.split('?')[0].split('#')[0];
        const hrefFileName = decodeURIComponent(hrefClean.split('/').pop() || '');
        const formatName = hrefFileName.includes('.') ? hrefFileName : filename;
        const lower = formatName.toLowerCase();

        if (lower.endsWith('.chronicle')) {
          const projectBook = await parseChronicleProject(buffer, filename);
          const targetChapterId = (restoreChapterId && projectBook.chapters.some(c => c.id === restoreChapterId))
            ? restoreChapterId
            : (projectBook.chapters[0]?.id || null);

          const newSession = createSessionFromBook(
            projectBook,
            'cloud',
            null,
            storedPath,
            false,
            targetChapterId,
            undefined,
            cloudMeta
          );

          const existingIndex = openFilesRef.current.findIndex(
            s => s.storageTarget === 'cloud' && (s.cloudFileName === storedPath || (s.cloudHref && s.cloudHref === href))
          );
          let sessionToUse = newSession;
          let nextFiles: OpenFileSession[];
          if (existingIndex >= 0) {
            sessionToUse = {
              ...newSession,
              id: openFilesRef.current[existingIndex].id,
            };
            nextFiles = openFilesRef.current.map((s, idx) => (idx === existingIndex ? sessionToUse : s));
          } else {
            nextFiles = [...openFilesRef.current, newSession];
          }
          openFilesRef.current = nextFiles;
          setOpenFiles(nextFiles);

          setActiveFileId(sessionToUse.id);
          activeFileIdRef.current = sessionToUse.id;

          bookRef.current = projectBook;
          setBook(projectBook);
          setBookSessionId(sessionToUse.bookSessionId);
          extractCssFromBook(projectBook);
          if (targetChapterId) {
            setActiveChapterId(targetChapterId);
            activeChapterIdRef.current = targetChapterId;
          }
          setStorageTarget('cloud');
          storageTargetRef.current = 'cloud';
          setLocalFilePath(null);
          localFilePathRef.current = null;
          setCloudFileName(storedPath);
          cloudFileNameRef.current = storedPath;
          cloudHrefRef.current = href;
          cloudLastModifiedRef.current = cloudMeta.lastModified;
          cloudLastModifiedTimestampRef.current = cloudMeta.lastModifiedTimestamp;
          cloudEtagRef.current = cloudMeta.etag;
          cloudSizeRef.current = cloudMeta.size;

          if (isTauri()) {
            saveCloudDesktopSession(href, storedPath, targetChapterId);
          }
          recordToLibrary(projectBook, 'cloud', null, href, storedPath, 'chronicle');
          setCastPresenceData(null);
          castPresenceDataRef.current = null;
          setIsPresenceCacheValid(false);
          isPresenceCacheValidRef.current = false;
          setIsDirtyState(false);
          isDirtyRef.current = false;
          if (isRestore) {
            setViewModeState('editor');
            const ch = projectBook.chapters.find(c => c.id === targetChapterId);
            const chTitle = ch?.title ? ` at "${ch.title}"` : '';
            showNotification('info', `Resumed "${projectBook.metadata.title}"${chTitle} from WebDAV cloud`);
          } else {
            showNotification('success', `Opened Chronicle "${projectBook.metadata.title}" from WebDAV!`);
          }
        } else if (isMarkdownFile(formatName) || isDocxFile(formatName)) {
          const isDocx = isDocxFile(formatName);
          const importedBook = isDocx
            ? await parseDocxToBook(buffer, formatName)
            : await parseMarkdownToBook(await blob.text(), formatName);
          const targetChapterId = (restoreChapterId && importedBook.chapters.some(c => c.id === restoreChapterId))
            ? restoreChapterId
            : (importedBook.chapters[0]?.id || null);
          const extRe = isDocx ? /\.docx$/i : /\.(md|markdown|mdown|mkd)$/i;
          const destCloudName = storedPath.replace(extRe, '.chronicle');

          let cloudSidecarExists = false;
          try {
            const sidecarMeta = await getFileMetadata(activeConfig, destCloudName);
            cloudSidecarExists = Boolean(sidecarMeta?.exists);
          } catch {
            /* ignore metadata probe errors */
          }

          // Keep cloudFileName null until explicit Save so auto-save never overwrites an existing cloud .chronicle
          const newSession = createSessionFromBook(
            importedBook,
            'cloud',
            null,
            null,
            true,
            targetChapterId,
            undefined,
            cloudMeta
          );

          const existingIndex = openFilesRef.current.findIndex(
            s => s.storageTarget === 'cloud' && (s.cloudHref && s.cloudHref === href)
          );
          let sessionToUse = newSession;
          let nextFiles: OpenFileSession[];
          if (existingIndex >= 0) {
            sessionToUse = {
              ...newSession,
              id: openFilesRef.current[existingIndex].id,
            };
            nextFiles = openFilesRef.current.map((s, idx) => (idx === existingIndex ? sessionToUse : s));
          } else {
            nextFiles = [...openFilesRef.current, newSession];
          }
          openFilesRef.current = nextFiles;
          setOpenFiles(nextFiles);

          setActiveFileId(sessionToUse.id);
          activeFileIdRef.current = sessionToUse.id;

          bookRef.current = importedBook;
          setBook(importedBook);
          setBookSessionId(sessionToUse.bookSessionId);
          extractCssFromBook(importedBook);
          if (targetChapterId) {
            setActiveChapterId(targetChapterId);
            activeChapterIdRef.current = targetChapterId;
          }
          setStorageTarget('cloud');
          storageTargetRef.current = 'cloud';
          setLocalFilePath(null);
          localFilePathRef.current = null;
          setCloudFileName(null);
          cloudFileNameRef.current = null;
          cloudHrefRef.current = href;
          cloudLastModifiedRef.current = cloudMeta.lastModified;
          cloudLastModifiedTimestampRef.current = cloudMeta.lastModifiedTimestamp;
          cloudEtagRef.current = cloudMeta.etag;
          cloudSizeRef.current = cloudMeta.size;

          try {
            if (isTauri()) {
              saveCloudDesktopSession(href, formatName, targetChapterId);
            }
            recordToLibrary(
              importedBook,
              'cloud',
              null,
              href,
              formatName,
              isDocx ? 'docx' : 'markdown'
            );
          } catch (persistErr) {
            console.warn('[Chronicle] Non-fatal post-import cloud persistence error:', persistErr);
          }
          setCastPresenceData(null);
          castPresenceDataRef.current = null;
          setIsPresenceCacheValid(false);
          isPresenceCacheValidRef.current = false;
          setIsDirty(true);
          isDirtyRef.current = true;
          setViewModeState('editor');
          if (isRestore) {
            const ch = importedBook.chapters.find(c => c.id === targetChapterId);
            const chTitle = ch?.title ? ` at "${ch.title}"` : '';
            showNotification('info', `Re-opened unsaved import "${importedBook.metadata.title}"${chTitle} from WebDAV cloud`);
          } else {
            showNotification(
              'success',
              cloudSidecarExists
                ? `Imported ${isDocx ? 'DOCX' : 'Markdown'} "${importedBook.metadata.title}" (${importedBook.chapters.length} chapter${
                    importedBook.chapters.length === 1 ? '' : 's'
                  }) from WebDAV. An existing .chronicle file was found—use Save to choose a destination.`
                : `Imported ${isDocx ? 'DOCX' : 'Markdown'} "${importedBook.metadata.title}" (${importedBook.chapters.length} chapter${
                    importedBook.chapters.length === 1 ? '' : 's'
                  }) from WebDAV!`
            );
          }
        } else {
          const parsed = await parseEpub(buffer, filename);
          const targetChapterId = (restoreChapterId && parsed.chapters.some(c => c.id === restoreChapterId))
            ? restoreChapterId
            : (parsed.chapters[0]?.id || null);
          const destCloudName = storedPath.replace(/\.epub$/i, '.chronicle');

          const newSession = createSessionFromBook(
            parsed,
            'cloud',
            null,
            destCloudName,
            false,
            targetChapterId,
            undefined,
            cloudMeta
          );

          const existingIndex = openFilesRef.current.findIndex(
            s => s.storageTarget === 'cloud' && (s.cloudFileName === destCloudName || (s.cloudHref && s.cloudHref === href))
          );
          let sessionToUse = newSession;
          let nextFiles: OpenFileSession[];
          if (existingIndex >= 0) {
            sessionToUse = {
              ...newSession,
              id: openFilesRef.current[existingIndex].id,
            };
            nextFiles = openFilesRef.current.map((s, idx) => (idx === existingIndex ? sessionToUse : s));
          } else {
            nextFiles = [...openFilesRef.current, newSession];
          }
          openFilesRef.current = nextFiles;
          setOpenFiles(nextFiles);

          setActiveFileId(sessionToUse.id);
          activeFileIdRef.current = sessionToUse.id;

          bookRef.current = parsed;
          setBook(parsed);
          setBookSessionId(sessionToUse.bookSessionId);
          extractCssFromBook(parsed);
          if (targetChapterId) {
            setActiveChapterId(targetChapterId);
            activeChapterIdRef.current = targetChapterId;
          }
          setStorageTarget('cloud');
          storageTargetRef.current = 'cloud';
          setLocalFilePath(null);
          localFilePathRef.current = null;
          setCloudFileName(destCloudName);
          cloudFileNameRef.current = destCloudName;
          cloudHrefRef.current = href;
          cloudLastModifiedRef.current = cloudMeta.lastModified;
          cloudLastModifiedTimestampRef.current = cloudMeta.lastModifiedTimestamp;
          cloudEtagRef.current = cloudMeta.etag;
          cloudSizeRef.current = cloudMeta.size;

          if (isTauri()) {
            saveCloudDesktopSession(href, destCloudName, targetChapterId);
          }
          recordToLibrary(parsed, 'cloud', null, href, destCloudName, 'epub');
          setCastPresenceData(null);
          castPresenceDataRef.current = null;
          setIsPresenceCacheValid(false);
          isPresenceCacheValidRef.current = false;
          setIsDirtyState(false);
          isDirtyRef.current = false;
          if (isRestore) {
            setViewModeState('editor');
            const ch = parsed.chapters.find(c => c.id === targetChapterId);
            const chTitle = ch?.title ? ` at "${ch.title}"` : '';
            showNotification('info', `Resumed "${parsed.metadata.title}"${chTitle} from WebDAV cloud`);
          } else {
            showNotification('success', `Imported EPUB "${parsed.metadata.title}" from WebDAV!`);
          }
        }
      } catch (err: any) {
        console.error(err);
        if (isRestore) {
          clearDesktopSession();
          if (showWelcomeOnStartupRef.current) {
            setIsWelcomeModalOpen(true);
          }
        }
        showNotification('error', `Failed to open cloud manuscript: ${err?.message || 'Unknown error'}`);
      } finally {
        setIsLoading(false);
      }
    },
    [createSessionFromBook, extractCssFromBook, showNotification, switchOpenFile]
  );

  const loadFromCloudRef = useRef(loadFromCloud);
  useEffect(() => {
    loadFromCloudRef.current = loadFromCloud;
  }, [loadFromCloud]);

  // Auto-restore previous desktop session on app launch (Tauri desktop: local file or cloud storage)
  const hasAttemptedDesktopRestoreRef = useRef<boolean>(false);
  useEffect(() => {
    if (!isTauri()) return;
    if (hasAttemptedDesktopRestoreRef.current) return;
    hasAttemptedDesktopRestoreRef.current = true;

    async function restorePreviousSession() {
      try {
        const settings = await loadAllSettings();
        const behavior = settings.startupBehavior || startupBehaviorRef.current || 'previous';
        if (behavior === 'library') {
          setIsLibraryOpen(true);
          setIsWelcomeModalOpen(false);
          setIsLoading(false);
          return;
        }

        const session = getDesktopSession();
        if (!session) {
          setIsLoading(false);
          return;
        }

        // 1. Cloud storage session
        if (session.target === 'cloud' || (!session.filePath && (session.cloudHref || session.cloudFileName))) {
          const cfg = webdavConfigRef.current || (await loadAllSettings()).webdavConfig;
          if (!isMountedRef.current) return;

          if (!cfg) {
            console.warn('[Chronicle Desktop] Cannot restore cloud session: WebDAV is not configured');
            clearDesktopSession();
            if (showWelcomeOnStartupRef.current) {
              setIsWelcomeModalOpen(true);
            }
            setIsLoading(false);
            return;
          }

          const href = session.cloudHref || session.cloudFileName!;
          const filename = session.cloudFileName || session.cloudHref!.split('/').pop() || 'manuscript.chronicle';

          await loadFromCloudRef.current(href, filename, true, session.cloudFileName || undefined, session.activeChapterId, true);
          return;
        }

        // 2. Local disk file session
        if (session.filePath) {
          const fileExists = await checkLocalFileExists(session.filePath);
          if (!isMountedRef.current) return;

          if (!fileExists) {
            console.info('[Chronicle Desktop] Previous session file no longer exists on disk:', session.filePath);
            clearDesktopSession();
            if (showWelcomeOnStartupRef.current) {
              setIsWelcomeModalOpen(true);
            }
            setIsLoading(false);
            return;
          }

          // Restore previous document & chapter
          await openLocalDocumentRef.current(session.filePath, true, session.activeChapterId, true);
        }
      } catch (err) {
        console.warn('[Chronicle Desktop] Could not restore previous session:', err);
        clearDesktopSession();
        if (showWelcomeOnStartupRef.current) {
          setIsWelcomeModalOpen(true);
        }
      } finally {
        if (isMountedRef.current) {
          setIsLoading(false);
        }
      }
    }

    restorePreviousSession();
  }, []);

  // Inactivity tracking & automatic remote cloud update check on re-activation (30-minute threshold)
  const lastActiveTimestampRef = useRef<number>(Date.now());
  const isCheckingCloudUpdateRef = useRef<boolean>(false);
  const INACTIVITY_THRESHOLD_MS = 30 * 60 * 1000; // 30 minutes

  const checkAndReloadCloudFileIfUpdated = useCallback(async () => {
    if (isCheckingCloudUpdateRef.current) return;
    if (storageTargetRef.current !== 'cloud') return;
    const targetHref = cloudHrefRef.current || cloudFileNameRef.current;
    const filename = cloudFileNameRef.current || targetHref?.split('/').pop() || 'manuscript.chronicle';
    if (!targetHref) return;

    isCheckingCloudUpdateRef.current = true;
    try {
      // Flush active editor DOM into memory before inspecting dirty/timestamp state
      flushCurrentEditorContent();

      const activeCfg = webdavConfigRef.current || (await loadAllSettings()).webdavConfig;
      if (!activeCfg) return;

      const remoteMeta = await getFileMetadata(activeCfg, targetHref);
      if (!remoteMeta || !remoteMeta.exists) return;

      const localTimestamp = cloudLastModifiedTimestampRef.current;
      const localEtag = cloudEtagRef.current;
      const localSize = cloudSizeRef.current;

      let isRemoteStrictlyNewer = false;

      // 1. Compare lastModified timestamp: remote must be strictly newer than local session timestamp
      if (remoteMeta.lastModifiedTimestamp && localTimestamp) {
        if (remoteMeta.lastModifiedTimestamp > localTimestamp + 1000) {
          isRemoteStrictlyNewer = true;
        } else {
          // Cloud version is older or identical to the currently open manuscript
          isRemoteStrictlyNewer = false;
        }
      } else if (remoteMeta.lastModifiedTimestamp && !localTimestamp) {
        // Local timestamp wasn't recorded initially: check if ETag or size indicates an update
        if (remoteMeta.etag && localEtag && remoteMeta.etag !== localEtag) {
          isRemoteStrictlyNewer = true;
        } else if (
          remoteMeta.size !== null &&
          localSize !== null &&
          localSize > 0 &&
          remoteMeta.size !== localSize
        ) {
          isRemoteStrictlyNewer = true;
        }
      } else if (remoteMeta.etag && localEtag && remoteMeta.etag !== localEtag) {
        // Fallback: ETag difference if timestamps were not provided by server
        isRemoteStrictlyNewer = true;
      }

      if (isRemoteStrictlyNewer) {
        if (!isDirtyRef.current) {
          // No unsaved local changes: reload updated manuscript in-place
          await loadFromCloudRef.current(
            targetHref,
            filename,
            true,
            cloudFileNameRef.current || filename,
            activeChapterIdRef.current,
            false
          );
          showNotification(
            'info',
            t('notifications.cloudFileReloaded') || 'Manuscript reloaded with latest changes from cloud (updated from another source).',
            undefined,
            6000,
            t('notifications.cloudUpdatedTitle') || 'Cloud Manuscript Updated'
          );
        } else {
          // Unsaved local edits exist: notify user with action to reload or keep local changes
          showNotification(
            'update',
            t('notifications.cloudConflictDetected') || 'The cloud manuscript has been modified from another source while you were away. You have unsaved local edits.',
            {
              label: t('notifications.reloadCloudVersion') || 'Reload Cloud Version',
              onClick: async () => {
                await loadFromCloudRef.current(
                  targetHref,
                  filename,
                  true,
                  cloudFileNameRef.current || filename,
                  activeChapterIdRef.current,
                  false
                );
              },
            },
            12000,
            t('notifications.cloudConflictTitle') || 'Cloud Conflict Detected'
          );
        }
      }
    } catch (err) {
      console.warn('[Cloud Auto-Check] Failed to check for remote cloud updates:', err);
    } finally {
      isCheckingCloudUpdateRef.current = false;
    }
  }, [flushCurrentEditorContent, showNotification, t]);

  const checkAndReloadCloudFileIfUpdatedRef = useRef(checkAndReloadCloudFileIfUpdated);
  useEffect(() => {
    checkAndReloadCloudFileIfUpdatedRef.current = checkAndReloadCloudFileIfUpdated;
  }, [checkAndReloadCloudFileIfUpdated]);

  // Setup activity and focus/visibility listeners for 30-minute inactivity check
  useEffect(() => {
    let lastThrottledRecord = Date.now();

    const handleUserActivity = () => {
      const now = Date.now();
      if (now - lastThrottledRecord > 5000) {
        lastThrottledRecord = now;
        lastActiveTimestampRef.current = now;
      }
    };

    const handleBlur = () => {
      lastActiveTimestampRef.current = Date.now();
    };

    const handleReactivation = () => {
      const now = Date.now();
      const inactiveDuration = now - lastActiveTimestampRef.current;
      lastActiveTimestampRef.current = now;
      lastThrottledRecord = now;

      if (inactiveDuration >= INACTIVITY_THRESHOLD_MS) {
        if (storageTargetRef.current === 'cloud' && (cloudFileNameRef.current || cloudHrefRef.current)) {
          checkAndReloadCloudFileIfUpdatedRef.current();
        }
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        handleReactivation();
      } else {
        handleBlur();
      }
    };

    window.addEventListener('focus', handleReactivation);
    window.addEventListener('blur', handleBlur);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('mousemove', handleUserActivity, { passive: true });
    window.addEventListener('pointerdown', handleUserActivity, { passive: true });
    window.addEventListener('keydown', handleUserActivity, { passive: true });
    window.addEventListener('scroll', handleUserActivity, { passive: true });
    window.addEventListener('touchstart', handleUserActivity, { passive: true });

    return () => {
      window.removeEventListener('focus', handleReactivation);
      window.removeEventListener('blur', handleBlur);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('mousemove', handleUserActivity);
      window.removeEventListener('pointerdown', handleUserActivity);
      window.removeEventListener('keydown', handleUserActivity);
      window.removeEventListener('scroll', handleUserActivity);
      window.removeEventListener('touchstart', handleUserActivity);
    };
  }, []);

  const saveProject = useCallback(
    async (
      overrideTarget?: StorageTarget,
      customFilename?: string,
      targetSubPath?: string,
      forceSaveAs: boolean = false,
      isAutoSave?: boolean
    ) => {
      isSavingRef.current = true;
      let currentBook = bookRef.current || book;
      if (!currentBook) {
        isSavingRef.current = false;
        return;
      }

      const currentSessionId = activeFileIdRef.current;
      let target = overrideTarget || storageTargetRef.current;
      if (!target && isTauri()) {
        target = 'local';
      }

      if (!target) {
        if (!isAutoSave) {
          setIsSaveDestinationOpen(true);
        }
        isSavingRef.current = false;
        return;
      }

      // Synchronously flush any active WYSIWYG editor DOM content into book before creating zip
      if (typeof document !== 'undefined') {
        const activeEl = document.activeElement;
        if (activeEl && activeEl.classList.contains('wysiwyg-content')) {
          const domContent = (activeEl as HTMLElement).innerHTML;
          const currentActiveCh = currentBook.chapters.find(c => c.id === activeChapterIdRef.current) || currentBook.chapters[0];
          if (currentActiveCh && currentActiveCh.content !== domContent) {
            const updatedOriginalXhtml = wrapInXhtml(
              restoreAssetUrls(domContent, currentActiveCh.fullPath, currentBook.assets),
              currentActiveCh.title
            );
            const updatedChapters = currentBook.chapters.map(c =>
              c.id === currentActiveCh.id
                ? {
                  ...c,
                  content: domContent,
                  originalXhtml: updatedOriginalXhtml,
                  wordCount: calculateWordCount(domContent),
                }
                : c
            );
            currentBook = {
              ...currentBook,
              chapters: updatedChapters,
            };
            bookRef.current = currentBook;
            setBook(currentBook);
          }
        }
      }

      // Capture the exact manuscript snapshot being saved to disk/cloud
      const saveSnapshot = currentBook;

      try {
        setIsSaving(true);
        const cleanTitle = (currentBook.metadata.title || 'manuscript').replace(/[^a-zA-Z0-9_-]/g, '_');
        const blob = await saveChronicleProject(currentBook);

        if (target === 'local') {
          if (isTauri()) {
            let destinationPath = localFilePathRef.current;

            // If forced Save As, or no path known yet, prompt user with native Save File Dialog
            if (forceSaveAs || !destinationPath) {
              if (isAutoSave) {
                return;
              }
              let defaultName = customFilename || (destinationPath ? destinationPath.split(/[\\/]/).pop() : `${cleanTitle}.chronicle`);
              if (!defaultName) defaultName = `${cleanTitle}.chronicle`;
              if (!defaultName.endsWith('.chronicle')) defaultName += '.chronicle';

              const pickedPath = await pickFileToSave(defaultName);
              if (!pickedPath) {
                // User cancelled native save dialog
                return;
              }
              destinationPath = pickedPath;
              if (!destinationPath.endsWith('.chronicle')) {
                destinationPath += '.chronicle';
              }
            }

            // Directly overwrite local file on disk
            await writeLocalBinaryFile(destinationPath, blob);

            setStorageTarget('local');
            storageTargetRef.current = 'local';
            setLocalFilePath(destinationPath);
            localFilePathRef.current = destinationPath;
            setCloudFileName(null);
            cloudFileNameRef.current = null;
            saveDesktopSession(destinationPath, activeChapterIdRef.current);
            recordToLibrary(saveSnapshot, 'local', destinationPath, null, null, 'chronicle');
            const savedFileName = destinationPath.split(/[\\/]/).pop() || `${cleanTitle}.chronicle`;

            if (bookRef.current === saveSnapshot) {
              setIsDirtyState(false);
              isDirtyRef.current = false;
            }

            // Update active session in openFiles
            setOpenFiles(prev =>
              prev.map(s =>
                s.id === currentSessionId
                  ? {
                    ...s,
                    book: saveSnapshot,
                    storageTarget: 'local',
                    localFilePath: destinationPath,
                    cloudFileName: null,
                    isDirty: bookRef.current === saveSnapshot ? false : s.isDirty,
                    lastAutoSavedAt: isAutoSave ? new Date() : s.lastAutoSavedAt,
                  }
                  : s
              )
            );

            if (isAutoSave) {
              setLastAutoSavedAt(new Date());
            } else {
              showNotification('success', `Saved project "${savedFileName}" locally!`);
            }
          } else {
            const downloadName = customFilename || `${cleanTitle}.chronicle`;
            let savedName = downloadName;
            if (forceSaveAs && !isAutoSave) {
              const res = await saveFileWithDialog(
                downloadName,
                {
                  name: 'Chronicle Project',
                  extensions: ['chronicle'],
                  mimeType: 'application/x-chronicle+zip',
                },
                blob
              );
              if (res.cancelled) return;
              if (res.fileName) savedName = res.fileName;
            } else {
              const url = URL.createObjectURL(blob);
              const a = document.createElement('a');
              a.href = url;
              a.download = downloadName;
              document.body.appendChild(a);
              a.click();
              document.body.removeChild(a);
              URL.revokeObjectURL(url);
            }
            recordToLibrary(saveSnapshot, 'local', savedName, null, null, 'chronicle');

            setStorageTarget('local');
            storageTargetRef.current = 'local';
            if (bookRef.current === saveSnapshot) {
              setIsDirtyState(false);
              isDirtyRef.current = false;
            }

            setOpenFiles(prev =>
              prev.map(s =>
                s.id === currentSessionId
                  ? {
                    ...s,
                    book: saveSnapshot,
                    storageTarget: 'local',
                    isDirty: bookRef.current === saveSnapshot ? false : s.isDirty,
                    lastAutoSavedAt: isAutoSave ? new Date() : s.lastAutoSavedAt,
                  }
                  : s
              )
            );

            if (isAutoSave) {
              setLastAutoSavedAt(new Date());
            } else {
              showNotification('success', `Saved project "${downloadName}" locally!`);
            }
          }
        } else if (target === 'cloud') {
          const activeCfg = webdavConfigRef.current || (await loadAllSettings()).webdavConfig;
          if (!activeCfg || (isAutoSave && !cloudFileNameRef.current)) {
            if (!isAutoSave) {
              if (!activeCfg) {
                setIsWebDavConfigOpen(true);
                showNotification('info', 'Please configure your WebDAV server to save to cloud storage.');
              }
            }
            return;
          }
          if (!isAutoSave && !customFilename && !cloudFileNameRef.current) {
            setIsSaveAsOpen(true);
            return;
          }

          let uploadName = customFilename || cloudFileNameRef.current || `${cleanTitle}.chronicle`;
          if (!uploadName.endsWith('.chronicle')) {
            uploadName += '.chronicle';
          }
          if (targetSubPath !== undefined) {
            const cleanSub = targetSubPath.trim().replace(/^\/+/, '').replace(/\/+$/, '');
            const nameOnly = uploadName.split('/').pop() || uploadName;
            uploadName = cleanSub ? `${cleanSub}/${nameOnly}` : nameOnly;
          }

          await uploadFile(activeCfg, uploadName, blob);

          let remoteMeta: WebDavFileMetadata | null = null;
          try {
            remoteMeta = await getFileMetadata(activeCfg, uploadName);
          } catch (err) {
            console.warn('[WebDAV] Could not fetch updated metadata after upload:', err);
          }

          const savedTimestamp = remoteMeta?.lastModifiedTimestamp || Date.now();
          const savedEtag = remoteMeta?.etag || null;
          const savedSize = remoteMeta?.size || blob.size;
          const savedLastModified = remoteMeta?.lastModified || null;

          setStorageTarget('cloud');
          storageTargetRef.current = 'cloud';
          setCloudFileName(uploadName);
          cloudFileNameRef.current = uploadName;
          cloudHrefRef.current = uploadName;
          cloudLastModifiedRef.current = savedLastModified;
          cloudLastModifiedTimestampRef.current = savedTimestamp;
          cloudEtagRef.current = savedEtag;
          cloudSizeRef.current = savedSize;
          setLocalFilePath(null);
          localFilePathRef.current = null;
          if (isTauri()) {
            saveCloudDesktopSession(uploadName, uploadName, activeChapterIdRef.current);
          }
          recordToLibrary(saveSnapshot, 'cloud', null, uploadName, uploadName, 'chronicle');
          if (bookRef.current === saveSnapshot) {
            setIsDirtyState(false);
            isDirtyRef.current = false;
          }

          setOpenFiles(prev =>
            prev.map(s =>
              s.id === currentSessionId
                ? {
                  ...s,
                  book: saveSnapshot,
                  storageTarget: 'cloud',
                  cloudFileName: uploadName,
                  cloudHref: uploadName,
                  cloudLastModified: savedLastModified,
                  cloudLastModifiedTimestamp: savedTimestamp,
                  cloudEtag: savedEtag,
                  cloudSize: savedSize,
                  localFilePath: null,
                  isDirty: bookRef.current === saveSnapshot ? false : s.isDirty,
                  lastAutoSavedAt: isAutoSave ? new Date() : s.lastAutoSavedAt,
                }
                : s
            )
          );

          if (isAutoSave) {
            setLastAutoSavedAt(new Date());
          } else {
            showNotification('success', `Saved and updated "${uploadName}" on WebDAV cloud!`);
          }
        }

        if (!isAutoSave) {
          try {
            confetti({
              particleCount: 80,
              spread: 70,
              origin: { y: 0.6 },
            });
          } catch {
            /* Confetti optional */
          }
        }
      } catch (err: any) {
        console.error(err);
        if (!isAutoSave) {
          showNotification('error', `Failed to save project: ${err?.message || 'Error'}`);
        }
      } finally {
        setIsSaving(false);
        // Keep isSavingRef active for 500ms after saving to guard against download blur / refocus triggers
        setTimeout(() => {
          isSavingRef.current = false;
        }, 500);
      }
    },
    [book, showNotification]
  );

  const saveAs = useCallback(
    async (target: StorageTarget, filename?: string, targetSubPath?: string) => {
      if (target === 'local' && isTauri()) {
        await saveProject('local', filename, undefined, true);
      } else {
        await saveProject(target, filename, targetSubPath);
      }
    },
    [saveProject]
  );

  // Auto-save timer effect: persists manuscript changes in background for local files (desktop) and cloud files (desktop & web)
  useEffect(() => {
    if (!autoSaveEnabled || !book || autoSaveInterval <= 0) {
      return;
    }

    const timer = setInterval(() => {
      if (!isDirtyRef.current || isSavingRef.current || !bookRef.current) {
        return;
      }

      const target = storageTargetRef.current;
      const canSaveLocal = isTauri() && (target === 'local' || (!target && isTauri())) && Boolean(localFilePathRef.current);
      const canSaveCloud = target === 'cloud' && Boolean(webdavConfigRef.current) && Boolean(cloudFileNameRef.current);

      if (canSaveLocal || canSaveCloud) {
        saveProject(undefined, undefined, undefined, false, true);
      }
    }, autoSaveInterval * 1000);

    return () => clearInterval(timer);
  }, [autoSaveEnabled, autoSaveInterval, book, saveProject]);

  const exportAndDownload = useCallback(async (): Promise<boolean> => {
    if (!book) return false;
    try {
      const cleanTitle = (book.metadata.title || 'book').replace(/[^a-zA-Z0-9_-]/g, '_');
      const result = await saveFileWithDialog(
        `${cleanTitle}.epub`,
        {
          name: 'EPUB Book',
          extensions: ['epub'],
          mimeType: 'application/epub+zip',
        },
        async () => {
          setIsLoading(true);
          return await exportEpub(book);
        }
      );

      if (!result.saved) {
        return false;
      }

      const exportedName = result.fileName || `${cleanTitle}.epub`;
      showNotification('success', `Exported "${exportedName}" successfully!`);

      try {
        confetti({
          particleCount: 80,
          spread: 70,
          origin: { y: 0.6 },
        });
      } catch {
        /* Confetti optional */
      }
      return true;
    } catch (err: any) {
      console.error(err);
      showNotification('error', `Failed to export EPUB: ${err?.message || 'Error'}`);
      return false;
    } finally {
      setIsLoading(false);
    }
  }, [book, showNotification]);

  const applyCustomCssToBook = useCallback(
    (newCss: string) => {
      if (!book) return;
      try {
        const bytes = new TextEncoder().encode(newCss);
        const existingCssAsset = book.assets.find(a => a.mediaType.includes('css'));
        const cssPath = existingCssAsset
          ? existingCssAsset.fullPath
          : book.opfDir
            ? `${book.opfDir}Styles/style.css`
            : 'OEBPS/Styles/style.css';
        const cssHref = existingCssAsset ? existingCssAsset.href : 'Styles/style.css';
        const cssId = existingCssAsset ? existingCssAsset.id : 'style';
        const blobUrl = URL.createObjectURL(new Blob([bytes.buffer as ArrayBuffer], { type: 'text/css' }));

        const updatedAssets = book.assets.filter(a => a.id !== cssId);
        updatedAssets.push({
          id: cssId,
          href: cssHref,
          fullPath: cssPath,
          mediaType: 'text/css',
          size: bytes.length,
          blobUrl,
          data: bytes,
        });

        const updatedRawFiles = new Map(book.rawFiles);
        updatedRawFiles.set(cssPath, bytes);

        const updatedManifest = {
          ...book.manifest,
          [cssId]: {
            id: cssId,
            href: cssHref,
            fullPath: cssPath,
            mediaType: 'text/css',
          },
        };

        setBook(prev =>
          prev
            ? {
              ...prev,
              assets: updatedAssets,
              rawFiles: updatedRawFiles,
              manifest: updatedManifest,
            }
            : null
        );

        setCustomCss(newCss);
        setIsDirty(true);
        showNotification('success', 'Applied stylesheet to book successfully!');
      } catch (err: any) {
        console.error(err);
        showNotification('error', 'Failed to apply stylesheet');
      }
    },
    [book, setIsDirty, showNotification]
  );

  const characters = useMemo(() => {
    return book?.writerData?.characters || [];
  }, [book]);

  const addCharacter = useCallback(
    (charUpdates?: Partial<CharacterProfile>): string => {
      const newId = `char-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
      const newChar: CharacterProfile = {
        id: newId,
        name: charUpdates?.name?.trim() || 'New Character',
        role: charUpdates?.role || 'Protagonist',
        archetype: charUpdates?.archetype || '',
        age: charUpdates?.age || '',
        aliases: charUpdates?.aliases || '',
        occupation: charUpdates?.occupation || '',
        oneLineSummary: charUpdates?.oneLineSummary || '',
        traits: charUpdates?.traits || [],
        appearance: charUpdates?.appearance || '',
        personality: charUpdates?.personality || '',
        motivation: charUpdates?.motivation || '',
        backstory: charUpdates?.backstory || '',
        notes: charUpdates?.notes || '',
        color: charUpdates?.color || '#3b82f6',
        avatarUrl: charUpdates?.avatarUrl || '',
        ...charUpdates,
      };

      setBook(prev => {
        if (!prev) return null;
        const currentChars = prev.writerData?.characters || [];
        return {
          ...prev,
          writerData: {
            ...prev.writerData,
            characters: [...currentChars, newChar],
          },
        };
      });
      setIsDirty(true);
      return newId;
    },
    [setIsDirty]
  );

  const updateCharacter = useCallback(
    (id: string, updates: Partial<CharacterProfile>) => {
      setBook(prev => {
        if (!prev) return null;
        const currentChars = prev.writerData?.characters || [];
        const updated = currentChars.map(c => (c.id === id ? { ...c, ...updates } : c));
        return {
          ...prev,
          writerData: {
            ...prev.writerData,
            characters: updated,
          },
        };
      });
      setIsDirty(true);
    },
    [setIsDirty]
  );

  const deleteCharacter = useCallback(
    (id: string) => {
      setBook(prev => {
        if (!prev) return null;
        const currentChars = prev.writerData?.characters || [];
        return {
          ...prev,
          writerData: {
            ...prev.writerData,
            characters: currentChars.filter(c => c.id !== id),
          },
        };
      });
      setIsDirty(true);
    },
    [setIsDirty]
  );

  const toggleCharacterTrait = useCallback(
    (characterId: string, traitId: string) => {
      setBook(prev => {
        if (!prev) return null;
        const currentChars = prev.writerData?.characters || [];
        const updated = currentChars.map(c => {
          if (c.id !== characterId) return c;
          const traits = (c.traits || []).map(t =>
            t.id === traitId ? { ...t, completed: !t.completed } : t
          );
          return { ...c, traits };
        });
        return {
          ...prev,
          writerData: {
            ...prev.writerData,
            characters: updated,
          },
        };
      });
      setIsDirty(true);
    },
    [setIsDirty]
  );

  const addCharacterTrait = useCallback(
    (characterId: string, traitText: string, category: string = 'custom') => {
      if (!traitText.trim()) return;
      const newTrait: CharacterTraitItem = {
        id: `trait-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
        text: traitText.trim(),
        completed: false,
        category,
      };

      setBook(prev => {
        if (!prev) return null;
        const currentChars = prev.writerData?.characters || [];
        const updated = currentChars.map(c => {
          if (c.id !== characterId) return c;
          return {
            ...c,
            traits: [...(c.traits || []), newTrait],
          };
        });
        return {
          ...prev,
          writerData: {
            ...prev.writerData,
            characters: updated,
          },
        };
      });
      setIsDirty(true);
    },
    [setIsDirty]
  );

  const removeCharacterTrait = useCallback(
    (characterId: string, traitId: string) => {
      setBook(prev => {
        if (!prev) return null;
        const currentChars = prev.writerData?.characters || [];
        const updated = currentChars.map(c => {
          if (c.id !== characterId) return c;
          return {
            ...c,
            traits: (c.traits || []).filter(t => t.id !== traitId),
          };
        });
        return {
          ...prev,
          writerData: {
            ...prev.writerData,
            characters: updated,
          },
        };
      });
      setIsDirty(true);
    },
    [setIsDirty]
  );

  // Locations / Settings Codex State & Actions
  const locations = useMemo(() => {
    return book?.writerData?.locations || [];
  }, [book]);

  const addLocation = useCallback((locUpdates?: Partial<LocationCodexEntry>): string => {
    const newId = `loc-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
    const newLoc: LocationCodexEntry = {
      id: newId,
      name: locUpdates?.name?.trim() || 'New Location',
      type: locUpdates?.type || 'Interior',
      scale: locUpdates?.scale || 'Building / Structure',
      aliases: locUpdates?.aliases || '',
      region: locUpdates?.region || '',
      oneLineSummary: locUpdates?.oneLineSummary || '',
      atmosphere: locUpdates?.atmosphere || '',
      sight: locUpdates?.sight || '',
      sound: locUpdates?.sound || '',
      smell: locUpdates?.smell || '',
      touchWeather: locUpdates?.touchWeather || '',
      features: locUpdates?.features || [],
      history: locUpdates?.history || '',
      lore: locUpdates?.lore || '',
      rulesHazards: locUpdates?.rulesHazards || '',
      significance: locUpdates?.significance || '',
      connectedCharacters: locUpdates?.connectedCharacters || [],
      connectedLocations: locUpdates?.connectedLocations || [],
      notes: locUpdates?.notes || '',
      color: locUpdates?.color || '#3b82f6',
      imageUrl: locUpdates?.imageUrl,
      ...locUpdates,
    };

    setBook(prev => {
      if (!prev) return null;
      const currentLocs = prev.writerData?.locations || [];
      return {
        ...prev,
        writerData: {
          ...prev.writerData,
          locations: [...currentLocs, newLoc],
        },
      };
    });
    setIsDirty(true);
    return newId;
  }, [setIsDirty]);

  const updateLocation = useCallback(
    (id: string, updates: Partial<LocationCodexEntry>) => {
      setBook(prev => {
        if (!prev) return null;
        const currentLocs = prev.writerData?.locations || [];
        const updated = currentLocs.map(l => (l.id === id ? { ...l, ...updates } : l));
        return {
          ...prev,
          writerData: {
            ...prev.writerData,
            locations: updated,
          },
        };
      });
      setIsDirty(true);
    },
    [setIsDirty]
  );

  const deleteLocation = useCallback(
    (id: string) => {
      setBook(prev => {
        if (!prev) return null;
        const currentLocs = prev.writerData?.locations || [];
        return {
          ...prev,
          writerData: {
            ...prev.writerData,
            locations: currentLocs.filter(l => l.id !== id),
          },
        };
      });
      setIsDirty(true);
    },
    [setIsDirty]
  );

  const toggleLocationFeature = useCallback(
    (locationId: string, featureId: string) => {
      setBook(prev => {
        if (!prev) return null;
        const currentLocs = prev.writerData?.locations || [];
        const updated = currentLocs.map(loc => {
          if (loc.id !== locationId) return loc;
          const features = (loc.features || []).map(f =>
            f.id === featureId ? { ...f, explored: !f.explored } : f
          );
          return { ...loc, features };
        });
        return {
          ...prev,
          writerData: {
            ...prev.writerData,
            locations: updated,
          },
        };
      });
      setIsDirty(true);
    },
    [setIsDirty]
  );

  const addLocationFeature = useCallback(
    (locationId: string, name: string, category: string = 'landmark') => {
      if (!name.trim()) return;
      const newFeature: LocationFeatureItem = {
        id: `feat-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
        name: name.trim(),
        explored: false,
        category,
      };

      setBook(prev => {
        if (!prev) return null;
        const currentLocs = prev.writerData?.locations || [];
        const updated = currentLocs.map(loc => {
          if (loc.id !== locationId) return loc;
          return {
            ...loc,
            features: [...(loc.features || []), newFeature],
          };
        });
        return {
          ...prev,
          writerData: {
            ...prev.writerData,
            locations: updated,
          },
        };
      });
      setIsDirty(true);
    },
    [setIsDirty]
  );

  const removeLocationFeature = useCallback(
    (locationId: string, featureId: string) => {
      setBook(prev => {
        if (!prev) return null;
        const currentLocs = prev.writerData?.locations || [];
        const updated = currentLocs.map(loc => {
          if (loc.id !== locationId) return loc;
          return {
            ...loc,
            features: (loc.features || []).filter(f => f.id !== featureId),
          };
        });
        return {
          ...prev,
          writerData: {
            ...prev.writerData,
            locations: updated,
          },
        };
      });
      setIsDirty(true);
    },
    [setIsDirty]
  );

  // Timeline State & Actions
  const [activeTimelineId, setActiveTimelineId] = useState<string | null>(null);

  const timelines = useMemo(() => {
    return book?.writerData?.timelines || [];
  }, [book]);

  // Set default activeTimelineId if not selected
  useEffect(() => {
    if (timelines.length > 0 && (!activeTimelineId || !timelines.some(t => t.id === activeTimelineId))) {
      setActiveTimelineId(timelines[0].id);
    }
  }, [timelines, activeTimelineId]);

  const createTimeline = useCallback((tlUpdates?: Partial<StoryTimeline>): string => {
    const newId = `timeline-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
    const newTimeline: StoryTimeline = {
      id: newId,
      title: tlUpdates?.title?.trim() || 'New Timeline',
      description: tlUpdates?.description || '',
      timescale: tlUpdates?.timescale || 'hours',
      color: tlUpdates?.color || '#3b82f6',
      totalUnitsPerSegment: tlUpdates?.totalUnitsPerSegment || 24,
      unitStep: tlUpdates?.unitStep || 2,
      segments: tlUpdates?.segments || [
        {
          id: `seg-${Date.now()}-1`,
          name: 'Day 1',
          events: [],
        },
      ],
      ...tlUpdates,
    };

    setBook(prev => {
      if (!prev) return null;
      const currentTimelines = prev.writerData?.timelines || [];
      return {
        ...prev,
        writerData: {
          ...prev.writerData,
          timelines: [...currentTimelines, newTimeline],
        },
      };
    });
    setActiveTimelineId(newId);
    setIsDirty(true);
    return newId;
  }, [setIsDirty]);

  const updateTimeline = useCallback((id: string, updates: Partial<StoryTimeline>) => {
    setBook(prev => {
      if (!prev) return null;
      const currentTimelines = prev.writerData?.timelines || [];
      const updated = currentTimelines.map(t => (t.id === id ? { ...t, ...updates } : t));
      return {
        ...prev,
        writerData: {
          ...prev.writerData,
          timelines: updated,
        },
      };
    });
    setIsDirty(true);
  }, [setIsDirty]);

  const deleteTimeline = useCallback((id: string) => {
    setBook(prev => {
      if (!prev) return null;
      const currentTimelines = prev.writerData?.timelines || [];
      const filtered = currentTimelines.filter(t => t.id !== id);
      return {
        ...prev,
        writerData: {
          ...prev.writerData,
          timelines: filtered,
        },
      };
    });
    setIsDirty(true);
  }, [setIsDirty]);

  const addTimelineSegment = useCallback((timelineId: string, name?: string) => {
    setBook(prev => {
      if (!prev) return null;
      const currentTimelines = prev.writerData?.timelines || [];
      const updated = currentTimelines.map(t => {
        if (t.id !== timelineId) return t;
        const count = t.segments.length + 1;
        const newSeg: TimelineSegment = {
          id: `seg-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
          name: name || `Day ${count}`,
          events: [],
        };
        return {
          ...t,
          segments: [...t.segments, newSeg],
        };
      });
      return {
        ...prev,
        writerData: {
          ...prev.writerData,
          timelines: updated,
        },
      };
    });
    setIsDirty(true);
  }, [setIsDirty]);

  const updateTimelineSegment = useCallback((timelineId: string, segmentId: string, updates: Partial<TimelineSegment>) => {
    setBook(prev => {
      if (!prev) return null;
      const currentTimelines = prev.writerData?.timelines || [];
      const updated = currentTimelines.map(t => {
        if (t.id !== timelineId) return t;
        const segments = t.segments.map(s => (s.id === segmentId ? { ...s, ...updates } : s));
        return { ...t, segments };
      });
      return {
        ...prev,
        writerData: {
          ...prev.writerData,
          timelines: updated,
        },
      };
    });
    setIsDirty(true);
  }, [setIsDirty]);

  const deleteTimelineSegment = useCallback((timelineId: string, segmentId: string) => {
    setBook(prev => {
      if (!prev) return null;
      const currentTimelines = prev.writerData?.timelines || [];
      const updated = currentTimelines.map(t => {
        if (t.id !== timelineId) return t;
        return {
          ...t,
          segments: t.segments.filter(s => s.id !== segmentId),
        };
      });
      return {
        ...prev,
        writerData: {
          ...prev.writerData,
          timelines: updated,
        },
      };
    });
    setIsDirty(true);
  }, [setIsDirty]);

  const addTimelineEvent = useCallback((timelineId: string, segmentId: string, eventData: Partial<TimelineEvent>) => {
    const newEvent: TimelineEvent = {
      id: `ev-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
      title: eventData.title?.trim() || 'New Event',
      description: eventData.description || '',
      start: typeof eventData.start === 'number' ? Math.max(0, eventData.start) : 0,
      duration: typeof eventData.duration === 'number' && eventData.duration > 0 ? eventData.duration : 2,
      color: eventData.color || '#2563eb',
      lane: typeof eventData.lane === 'number' ? eventData.lane : 0,
      characters: eventData.characters || [],
      notes: eventData.notes || '',
      ...eventData,
    };

    setBook(prev => {
      if (!prev) return null;
      const currentTimelines = prev.writerData?.timelines || [];
      const updated = currentTimelines.map(t => {
        if (t.id !== timelineId) return t;
        const segments = t.segments.map(s => {
          if (s.id !== segmentId) return s;
          return {
            ...s,
            events: [...s.events, newEvent],
          };
        });
        return { ...t, segments };
      });
      return {
        ...prev,
        writerData: {
          ...prev.writerData,
          timelines: updated,
        },
      };
    });
    setIsDirty(true);
  }, [setIsDirty]);

  const updateTimelineEvent = useCallback((timelineId: string, segmentId: string, eventId: string, updates: Partial<TimelineEvent>) => {
    setBook(prev => {
      if (!prev) return null;
      const currentTimelines = prev.writerData?.timelines || [];
      const updated = currentTimelines.map(t => {
        if (t.id !== timelineId) return t;
        const segments = t.segments.map(s => {
          if (s.id !== segmentId) return s;
          const events = s.events.map(e => (e.id === eventId ? { ...e, ...updates } : e));
          return { ...s, events };
        });
        return { ...t, segments };
      });
      return {
        ...prev,
        writerData: {
          ...prev.writerData,
          timelines: updated,
        },
      };
    });
    setIsDirty(true);
  }, [setIsDirty]);

  const deleteTimelineEvent = useCallback((timelineId: string, segmentId: string, eventId: string) => {
    setBook(prev => {
      if (!prev) return null;
      const currentTimelines = prev.writerData?.timelines || [];
      const updated = currentTimelines.map(t => {
        if (t.id !== timelineId) return t;
        const segments = t.segments.map(s => {
          if (s.id !== segmentId) return s;
          return {
            ...s,
            events: s.events.filter(e => e.id !== eventId),
          };
        });
        return { ...t, segments };
      });
      return {
        ...prev,
        writerData: {
          ...prev.writerData,
          timelines: updated,
        },
      };
    });
    setIsDirty(true);
  }, [setIsDirty]);

  // Author Comments & Highlighting
  const toggleCommentHighlights = useCallback(() => {
    setShowCommentHighlights(prev => !prev);
  }, []);

  const comments = useMemo(() => {
    return book?.writerData?.comments || [];
  }, [book]);

  const chapterComments = useMemo(() => {
    if (!activeChapterId) return [];
    return (book?.writerData?.comments || []).filter(c => c.chapterId === activeChapterId);
  }, [book, activeChapterId]);

  const addComment = useCallback(
    (
      chapterId: string,
      selectedText: string,
      commentText: string,
      color: string = DEFAULT_HIGHLIGHT_COLOR,
      customId?: string,
      newChapterContent?: string
    ): AuthorComment => {
      const commentId = customId || `comment-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
      const newComment: AuthorComment = {
        id: commentId,
        chapterId,
        selectedText: selectedText.trim(),
        comment: commentText.trim(),
        color,
        createdAt: new Date().toISOString(),
      };
      commentHistoryCacheRef.current.set(newComment.id, newComment);

      const currentBook = bookRef.current;
      if (currentBook) {
        const currentComments = currentBook.writerData?.comments || [];
        let updatedChapters = currentBook.chapters;

        if (newChapterContent !== undefined) {
          const targetChapter = currentBook.chapters.find(c => c.id === chapterId);
          if (targetChapter) {
            const updatedOriginalXhtml = wrapInXhtml(
              restoreAssetUrls(newChapterContent, targetChapter.fullPath, currentBook.assets),
              targetChapter.title
            );
            updatedChapters = currentBook.chapters.map(c =>
              c.id === chapterId
                ? {
                  ...c,
                  content: newChapterContent,
                  originalXhtml: updatedOriginalXhtml,
                  wordCount: calculateWordCount(newChapterContent),
                }
                : c
            );
          }
        }

        const updatedBook: EpubBook = {
          ...currentBook,
          chapters: updatedChapters,
          writerData: {
            ...currentBook.writerData,
            comments: [...currentComments, newComment],
          },
        };

        bookRef.current = updatedBook;
        setBook(updatedBook);
        setIsDirty(true);
      }

      setActiveCommentId(newComment.id);
      showNotification('success', 'Comment added');
      return newComment;
    },
    [showNotification, setIsDirty]
  );

  const updateComment = useCallback(
    (commentId: string, updates: { comment?: string; color?: string }) => {
      const currentBook = bookRef.current;
      if (!currentBook) return;

      const currentComments = currentBook.writerData?.comments || [];
      const target = currentComments.find(c => c.id === commentId);
      const updatedComments = currentComments.map(c => {
        if (c.id === commentId) {
          const updated = { ...c, ...updates, updatedAt: new Date().toISOString() };
          commentHistoryCacheRef.current.set(commentId, updated);
          return updated;
        }
        return c;
      });

      let updatedChapters = currentBook.chapters;
      if (target && updates.color && updates.color !== target.color) {
        updatedChapters = currentBook.chapters.map(ch => {
          if (ch.id === target.chapterId) {
            return {
              ...ch,
              content: updateCommentHighlightColorInHtml(ch.content, commentId, updates.color!),
            };
          }
          return ch;
        });
      }

      const updatedBook: EpubBook = {
        ...currentBook,
        chapters: updatedChapters,
        writerData: {
          ...currentBook.writerData,
          comments: updatedComments,
        },
      };

      bookRef.current = updatedBook;
      setBook(updatedBook);
      setIsDirty(true);
    },
    [setIsDirty]
  );

  const deleteComment = useCallback(
    (commentId: string) => {
      const currentBook = bookRef.current;
      if (!currentBook) return;

      const currentComments = currentBook.writerData?.comments || [];
      const target = currentComments.find(c => c.id === commentId);
      if (target) {
        commentHistoryCacheRef.current.set(commentId, target);
      }
      const filtered = currentComments.filter(c => c.id !== commentId);

      let updatedChapters = currentBook.chapters;
      if (target) {
        updatedChapters = currentBook.chapters.map(ch => {
          if (ch.id === target.chapterId) {
            return {
              ...ch,
              content: unwrapCommentHighlightInHtml(ch.content, commentId),
            };
          }
          return ch;
        });
      }

      const updatedBook: EpubBook = {
        ...currentBook,
        chapters: updatedChapters,
        writerData: {
          ...currentBook.writerData,
          comments: filtered,
        },
      };

      bookRef.current = updatedBook;
      setBook(updatedBook);
      if (activeCommentId === commentId) {
        setActiveCommentId(null);
      }
      setIsDirty(true);
      showNotification('info', 'Comment removed');
    },
    [activeCommentId, showNotification, setIsDirty]
  );

  // Snapshots (Time Machine) State & Actions
  const [isSnapshotsModalOpen, setIsSnapshotsModalOpen] = useState<boolean>(false);

  const snapshots = useMemo(() => {
    return book?.writerData?.snapshots || [];
  }, [book]);

  const createSnapshot = useCallback(
    (name?: string, description?: string): StorySnapshot => {
      let currentBook = bookRef.current || book;
      if (!currentBook) {
        throw new Error('Cannot create snapshot: No manuscript loaded');
      }

      // Synchronously flush any active WYSIWYG editor DOM content into book before creating snapshot
      if (typeof document !== 'undefined') {
        const wysiwygEl = document.querySelector('.wysiwyg-content');
        if (wysiwygEl) {
          const domContent = (wysiwygEl as HTMLElement).innerHTML;
          const currentActiveCh = currentBook.chapters.find(c => c.id === activeChapterId) || currentBook.chapters[0];
          if (currentActiveCh && currentActiveCh.content !== domContent) {
            const updatedOriginalXhtml = wrapInXhtml(
              restoreAssetUrls(domContent, currentActiveCh.fullPath, currentBook.assets),
              currentActiveCh.title
            );
            const updatedChapters = currentBook.chapters.map(c =>
              c.id === currentActiveCh.id
                ? {
                  ...c,
                  content: domContent,
                  originalXhtml: updatedOriginalXhtml,
                  wordCount: calculateWordCount(domContent),
                }
                : c
            );
            currentBook = {
              ...currentBook,
              chapters: updatedChapters,
            };
            bookRef.current = currentBook;
            setBook(currentBook);
          }
        }
      }

      const totalWordCount = currentBook.chapters.reduce((acc, c) => acc + (c.wordCount || 0), 0);
      const createdAt = new Date().toISOString();
      const now = new Date();
      const formattedDate = now.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
      const formattedTime = now.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
      const defaultName = name?.trim() || `Snapshot — ${formattedDate}, ${formattedTime}`;

      const snapshotData: StorySnapshotData = {
        metadata: JSON.parse(JSON.stringify(currentBook.metadata)),
        toc: JSON.parse(JSON.stringify(currentBook.toc)),
        chapters: JSON.parse(JSON.stringify(currentBook.chapters)),
        folders: JSON.parse(JSON.stringify(currentBook.folders || [])),
        characters: JSON.parse(JSON.stringify(currentBook.writerData?.characters || [])),
        locations: JSON.parse(JSON.stringify(currentBook.writerData?.locations || [])),
        timelines: JSON.parse(JSON.stringify(currentBook.writerData?.timelines || [])),
        comments: JSON.parse(JSON.stringify(currentBook.writerData?.comments || [])),
        worldbuilding: JSON.parse(JSON.stringify(currentBook.writerData?.worldbuilding || [])),
        synopsis: currentBook.writerData?.synopsis || '',
        customNotes: currentBook.writerData?.customNotes || '',
      };

      const newSnapshot: StorySnapshot = {
        id: `snapshot-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
        name: defaultName,
        description: description?.trim() || undefined,
        createdAt,
        totalWordCount,
        chapterCount: currentBook.chapters.length,
        data: snapshotData,
      };

      setBook(prev => {
        if (!prev) return null;
        const currentSnapshots = prev.writerData?.snapshots || [];
        return {
          ...prev,
          writerData: {
            ...prev.writerData,
            snapshots: [newSnapshot, ...currentSnapshots],
          },
        };
      });

      setIsDirty(true);
      showNotification('success', `Captured snapshot: "${defaultName}"`);
      return newSnapshot;
    },
    [book, activeChapterId, setIsDirty, showNotification]
  );

  const updateSnapshot = useCallback(
    (id: string, updates: { name?: string; description?: string }) => {
      setBook(prev => {
        if (!prev) return null;
        const currentSnapshots = prev.writerData?.snapshots || [];
        const updated = currentSnapshots.map(s => (s.id === id ? { ...s, ...updates } : s));
        return {
          ...prev,
          writerData: {
            ...prev.writerData,
            snapshots: updated,
          },
        };
      });
      setIsDirty(true);
      showNotification('success', 'Snapshot details updated');
    },
    [setIsDirty, showNotification]
  );

  const deleteSnapshot = useCallback(
    (id: string) => {
      setBook(prev => {
        if (!prev) return null;
        const currentSnapshots = prev.writerData?.snapshots || [];
        const filtered = currentSnapshots.filter(s => s.id !== id);
        return {
          ...prev,
          writerData: {
            ...prev.writerData,
            snapshots: filtered,
          },
        };
      });
      setIsDirty(true);
      showNotification('info', 'Snapshot deleted');
    },
    [setIsDirty, showNotification]
  );

  const restoreSnapshot = useCallback(
    (id: string, options?: SnapshotRestoreOptions) => {
      const currentBook = bookRef.current || book;
      if (!currentBook) return;

      const target = (currentBook.writerData?.snapshots || []).find(s => s.id === id);
      if (!target) {
        showNotification('error', 'Snapshot not found');
        return;
      }

      // Check if full restore (no options provided or all booleans undefined)
      const isFullRestore =
        !options ||
        (options.chapters === undefined &&
          options.characters === undefined &&
          options.locations === undefined &&
          options.timelines === undefined &&
          options.worldbuilding === undefined &&
          options.comments === undefined &&
          options.metadata === undefined &&
          options.synopsis === undefined);

      const restoreChapters = isFullRestore || !!options?.chapters;
      const restoreCharacters = isFullRestore || !!options?.characters;
      const restoreLocations = isFullRestore || !!options?.locations;
      const restoreTimelines = isFullRestore || !!options?.timelines;
      const restoreWorldbuilding = isFullRestore || !!options?.worldbuilding;
      const restoreComments = isFullRestore || !!options?.comments;
      const restoreMetadata = isFullRestore || !!options?.metadata;
      const restoreSynopsis = isFullRestore || !!options?.synopsis;

      const restoredItemLabels: string[] = [];

      // 1. Chapters & TOC & Spine
      let nextChapters = currentBook.chapters;
      let nextToc = currentBook.toc;
      let nextSpine = currentBook.spine;

      if (restoreChapters) {
        if (options?.selectedChapterIds && options.selectedChapterIds.length > 0) {
          const snapshotChapters = target.data.chapters || [];
          const selectedChMap = new Map<string, EpubChapter>();
          snapshotChapters.forEach(c => {
            if (options.selectedChapterIds!.includes(c.id)) {
              selectedChMap.set(c.id, JSON.parse(JSON.stringify(c)));
            }
          });

          const updatedList = currentBook.chapters.map(existing => {
            if (selectedChMap.has(existing.id)) {
              const restored = selectedChMap.get(existing.id)!;
              selectedChMap.delete(existing.id);
              return restored;
            }
            return existing;
          });

          selectedChMap.forEach(newCh => {
            updatedList.push(newCh);
          });

          nextChapters = updatedList;
          nextSpine = nextChapters.map(c => ({ idref: c.id }));
          nextToc = nextChapters.map(c => {
            const existingToc = currentBook.toc.find(t => t.href === c.href || t.id === c.id);
            const snapshotToc = target.data.toc?.find(t => t.href === c.href || t.id === c.id);
            return (
              snapshotToc ||
              existingToc || {
                id: c.id,
                title: c.title,
                href: c.href,
                chapterId: c.id,
                level: 1,
              }
            );
          });
          restoredItemLabels.push(
            `${options.selectedChapterIds.length} Chapter${options.selectedChapterIds.length === 1 ? '' : 's'}`
          );
        } else {
          nextChapters = JSON.parse(JSON.stringify(target.data.chapters || []));
          nextToc = JSON.parse(JSON.stringify(target.data.toc || []));
          nextSpine = nextChapters.map((c: EpubChapter) => ({ idref: c.id }));
          restoredItemLabels.push('Chapters');
        }
      }

      // Folders
      let nextFolders = currentBook.folders;
      if (restoreChapters && target.data.folders) {
        nextFolders = JSON.parse(JSON.stringify(target.data.folders));
      }

      // 2. Metadata
      let nextMetadata = currentBook.metadata;
      if (restoreMetadata) {
        nextMetadata = JSON.parse(JSON.stringify(target.data.metadata));
        restoredItemLabels.push('Book Metadata');
      }

      // 3. Characters
      let nextCharacters = currentBook.writerData?.characters || [];
      if (restoreCharacters) {
        if (options?.selectedCharacterIds && options.selectedCharacterIds.length > 0) {
          const snapshotChars = target.data.characters || [];
          const selectedCharMap = new Map<string, CharacterProfile>();
          snapshotChars.forEach(c => {
            if (options.selectedCharacterIds!.includes(c.id)) {
              selectedCharMap.set(c.id, JSON.parse(JSON.stringify(c)));
            }
          });
          const merged = (currentBook.writerData?.characters || []).map(existing => {
            if (selectedCharMap.has(existing.id)) {
              const restored = selectedCharMap.get(existing.id)!;
              selectedCharMap.delete(existing.id);
              return restored;
            }
            return existing;
          });
          selectedCharMap.forEach(newChar => merged.push(newChar));
          nextCharacters = merged;
          restoredItemLabels.push(
            `${options.selectedCharacterIds.length} Character Sheet${options.selectedCharacterIds.length === 1 ? '' : 's'}`
          );
        } else {
          nextCharacters = JSON.parse(JSON.stringify(target.data.characters || []));
          restoredItemLabels.push('Character Sheets');
        }
      }

      // 4. Locations
      let nextLocations = currentBook.writerData?.locations || [];
      if (restoreLocations) {
        if (options?.selectedLocationIds && options.selectedLocationIds.length > 0) {
          const snapshotLocs = target.data.locations || [];
          const selectedLocMap = new Map<string, LocationCodexEntry>();
          snapshotLocs.forEach(l => {
            if (options.selectedLocationIds!.includes(l.id)) {
              selectedLocMap.set(l.id, JSON.parse(JSON.stringify(l)));
            }
          });
          const merged = (currentBook.writerData?.locations || []).map(existing => {
            if (selectedLocMap.has(existing.id)) {
              const restored = selectedLocMap.get(existing.id)!;
              selectedLocMap.delete(existing.id);
              return restored;
            }
            return existing;
          });
          selectedLocMap.forEach(newLoc => merged.push(newLoc));
          nextLocations = merged;
          restoredItemLabels.push(
            `${options.selectedLocationIds.length} Location${options.selectedLocationIds.length === 1 ? '' : 's'}`
          );
        } else {
          nextLocations = JSON.parse(JSON.stringify(target.data.locations || []));
          restoredItemLabels.push('Location Codex');
        }
      }

      // 5. Timelines
      let nextTimelines = currentBook.writerData?.timelines || [];
      if (restoreTimelines) {
        if (options?.selectedTimelineIds && options.selectedTimelineIds.length > 0) {
          const snapshotTimelines = target.data.timelines || [];
          const selectedTimeMap = new Map<string, StoryTimeline>();
          snapshotTimelines.forEach(t => {
            if (options.selectedTimelineIds!.includes(t.id)) {
              selectedTimeMap.set(t.id, JSON.parse(JSON.stringify(t)));
            }
          });
          const merged = (currentBook.writerData?.timelines || []).map(existing => {
            if (selectedTimeMap.has(existing.id)) {
              const restored = selectedTimeMap.get(existing.id)!;
              selectedTimeMap.delete(existing.id);
              return restored;
            }
            return existing;
          });
          selectedTimeMap.forEach(newT => merged.push(newT));
          nextTimelines = merged;
          restoredItemLabels.push(
            `${options.selectedTimelineIds.length} Timeline${options.selectedTimelineIds.length === 1 ? '' : 's'}`
          );
        } else {
          nextTimelines = JSON.parse(JSON.stringify(target.data.timelines || []));
          restoredItemLabels.push('Timelines');
        }
      }

      // 6. Worldbuilding
      let nextWorldbuilding = currentBook.writerData?.worldbuilding || [];
      if (restoreWorldbuilding) {
        if (options?.selectedWorldbuildingIds && options.selectedWorldbuildingIds.length > 0) {
          const snapshotWb = target.data.worldbuilding || [];
          const selectedWbMap = new Map<string, any>();
          snapshotWb.forEach(w => {
            if (options.selectedWorldbuildingIds!.includes(w.id)) {
              selectedWbMap.set(w.id, JSON.parse(JSON.stringify(w)));
            }
          });
          const merged = (currentBook.writerData?.worldbuilding || []).map(existing => {
            if (selectedWbMap.has(existing.id)) {
              const restored = selectedWbMap.get(existing.id)!;
              selectedWbMap.delete(existing.id);
              return restored;
            }
            return existing;
          });
          selectedWbMap.forEach(newWb => merged.push(newWb));
          nextWorldbuilding = merged;
          restoredItemLabels.push(
            `${options.selectedWorldbuildingIds.length} Worldbuilding Note${options.selectedWorldbuildingIds.length === 1 ? '' : 's'}`
          );
        } else {
          nextWorldbuilding = JSON.parse(JSON.stringify(target.data.worldbuilding || []));
          restoredItemLabels.push('Worldbuilding Notes');
        }
      }

      // 7. Comments
      let nextComments = currentBook.writerData?.comments || [];
      if (restoreComments) {
        if (options?.selectedCommentIds && options.selectedCommentIds.length > 0) {
          const snapshotComments = target.data.comments || [];
          const selectedCommMap = new Map<string, AuthorComment>();
          snapshotComments.forEach(c => {
            if (options.selectedCommentIds!.includes(c.id)) {
              selectedCommMap.set(c.id, JSON.parse(JSON.stringify(c)));
            }
          });
          const merged = (currentBook.writerData?.comments || []).map(existing => {
            if (selectedCommMap.has(existing.id)) {
              const restored = selectedCommMap.get(existing.id)!;
              selectedCommMap.delete(existing.id);
              return restored;
            }
            return existing;
          });
          selectedCommMap.forEach(newComm => merged.push(newComm));
          nextComments = merged;
          restoredItemLabels.push(
            `${options.selectedCommentIds.length} Comment${options.selectedCommentIds.length === 1 ? '' : 's'}`
          );
        } else {
          nextComments = JSON.parse(JSON.stringify(target.data.comments || []));
          restoredItemLabels.push('Author Comments');
        }
      }

      // 8. Synopsis & Notes
      let nextSynopsis = currentBook.writerData?.synopsis || '';
      let nextCustomNotes = currentBook.writerData?.customNotes || '';
      if (restoreSynopsis) {
        nextSynopsis = target.data.synopsis || '';
        nextCustomNotes = target.data.customNotes || '';
        restoredItemLabels.push('Synopsis & Notes');
      }

      const updatedBook: EpubBook = {
        ...currentBook,
        metadata: nextMetadata,
        toc: nextToc,
        chapters: nextChapters,
        folders: nextFolders,
        spine: nextSpine,
        writerData: {
          ...currentBook.writerData,
          characters: nextCharacters,
          locations: nextLocations,
          timelines: nextTimelines,
          comments: nextComments,
          worldbuilding: nextWorldbuilding,
          synopsis: nextSynopsis,
          customNotes: nextCustomNotes,
        },
      };

      bookRef.current = updatedBook;
      setBook(updatedBook);

      if (restoreChapters && nextChapters.length > 0) {
        const stillValidActive = nextChapters.find((c: EpubChapter) => c.id === activeChapterId);
        setActiveChapterId(stillValidActive ? stillValidActive.id : nextChapters[0].id);
      }

      refreshBookSession();
      setCastPresenceData(null);
      setIsPresenceCacheValid(false);
      setIsDirty(true);

      const restoreMsg = isFullRestore
        ? `Restored manuscript to snapshot: "${target.name}"`
        : `Restored ${restoredItemLabels.join(', ')} from snapshot: "${target.name}"`;

      showNotification('success', restoreMsg);
    },
    [book, activeChapterId, showNotification, setIsDirty, refreshBookSession]
  );

  return (
    <EpubContext.Provider
      value={{
        openFiles,
        activeFileId,
        switchOpenFile,
        closeOpenFile,
        book,
        bookSessionId,
        refreshBookSession,
        isLoading,
        isSaving,
        activeChapterId,
        setActiveChapterId,
        activeChapter,
        loadEpubFile,
        loadAnyFile,
        openLocalDocument,
        loadSampleBook,
        createNewBook,
        saveProject,
        saveAs,
        loadFromCloud,
        checkAndReloadCloudFileIfUpdated,
        autoSaveEnabled,
        setAutoSaveEnabled,
        autoSaveInterval,
        setAutoSaveInterval,
        lastAutoSavedAt,
        primaryMode,
        setPrimaryMode,
        lastWriteView,
        lastKnowledgeBaseView,
        lastPublishView,
        viewMode,
        setViewMode,
        editorSubMode,
        setEditorSubMode,
        readerTheme,
        setReaderTheme,
        customPaperTone,
        setCustomPaperTone,
        readerFont,
        setReaderFont,
        readerFontSize,
        setReaderFontSize,
        readerLineHeight,
        setReaderLineHeight,
        readerMarginWidth,
        setReaderMarginWidth,
        editorWidth,
        setEditorWidth,
        editorLayout,
        setEditorLayout,
        customCss,
        setCustomCss,
        applyCustomCssToBook,
        isDirty,
        notification,
        storageTarget,
        setStorageTarget,
        localFilePath,
        setLocalFilePath,
        cloudFileName,
        setCloudFileName,
        webdavConfig,
        isWebDavConnected,
        updateWebDavConfig,
        isWebDavConfigOpen,
        setIsWebDavConfigOpen,
        isSaveDestinationOpen,
        setIsSaveDestinationOpen,
        isSaveAsOpen,
        setIsSaveAsOpen,
        isCloudBrowserOpen,
        setIsCloudBrowserOpen,
        isCloudDesktopNoticeOpen,
        setIsCloudDesktopNoticeOpen,
        isWelcomeModalOpen,
        setIsWelcomeModalOpen,
        showWelcomeOnStartup,
        setShowWelcomeOnStartup,
        isExportModalOpen,
        setIsExportModalOpen,
        isCharacterSidebarOpen,
        setIsCharacterSidebarOpen,
        isCharacterSidebarDocked,
        setIsCharacterSidebarDocked,
        isLocationSidebarOpen,
        setIsLocationSidebarOpen,
        isLocationSidebarDocked,
        setIsLocationSidebarDocked,
        uiTheme,
        setUiTheme,
        customThemes,
        saveCustomTheme,
        deleteCustomTheme,
        duplicateCustomTheme,
        applyCustomTheme,
        minimalistMode,
        setMinimalistMode,
        toggleMinimalistMode,
        isZenMode,
        setZenMode,
        toggleZenMode,
        zenSettings,
        updateZenSettings,
        todayWordsCount,
        isSettingsOpen,
        setIsSettingsOpen,
        settingsInitialTab,
        openSettings,
        closeSettings,
        checkUpdatesOnStartup,
        setCheckUpdatesOnStartup,
        isUpdateAvailable,
        latestRelease,
        checkForUpdatesManually,
        pendingUnsavedAction,
        setPendingUnsavedAction,
        folders: book?.folders || [],
        createFolder,
        updateFolder,
        deleteFolder,
        toggleFolderExpanded,
        reorderBinderItem,
        moveItemToRootEnd,
        updateChapterContent,
        updateChapterTitle,
        reorderChapters,
        deleteChapter,
        addBlankChapter,
        splitCurrentChapter,
        splitAtHeading,
        splitAtTextMarker,
        updateMetadata,
        updateToc,
        sidebarCollapsed,
        setSidebarCollapsed,
        toggleSidebar,
        totalWordCount,
        totalReadingTimeMinutes,
        updateCoverImage,
        generateCustomCover,
        resetToDefaultCover,
        exportAndDownload,
        showNotification,
        dismissNotification,
        characters,
        addCharacter,
        updateCharacter,
        deleteCharacter,
        toggleCharacterTrait,
        addCharacterTrait,
        removeCharacterTrait,
        locations,
        addLocation,
        updateLocation,
        deleteLocation,
        toggleLocationFeature,
        addLocationFeature,
        removeLocationFeature,
        timelines,
        activeTimelineId,
        setActiveTimelineId,
        createTimeline,
        updateTimeline,
        deleteTimeline,
        addTimelineSegment,
        updateTimelineSegment,
        deleteTimelineSegment,
        addTimelineEvent,
        updateTimelineEvent,
        deleteTimelineEvent,
        comments,
        chapterComments,
        activeCommentId,
        setActiveCommentId,
        isCommentsSidebarOpen,
        setIsCommentsSidebarOpen,
        isCommentsSidebarDocked,
        setIsCommentsSidebarDocked,
        showCommentHighlights,
        setShowCommentHighlights,
        toggleCommentHighlights,
        addComment,
        updateComment,
        deleteComment,
        snapshots,
        isSnapshotsModalOpen,
        setIsSnapshotsModalOpen,
        createSnapshot,
        updateSnapshot,
        deleteSnapshot,
        restoreSnapshot,
        castPresenceData,
        isPresenceCacheValid,
        isPresenceAnalyzing,
        presenceProgress,
        runCastPresenceAnalysis,
        invalidatePresenceCache,
        libraryItems,
        isLibraryOpen,
        setIsLibraryOpen,
        removeLibraryBook,
        startupBehavior,
        setStartupBehavior,
        recordToLibrary,
      }}
    >
      {children}
    </EpubContext.Provider>
  );
};

export function useEpub(): EpubContextType {
  const context = useContext(EpubContext);
  if (!context) {
    throw new Error('useEpub must be used within an EpubProvider');
  }
  return context;
}
