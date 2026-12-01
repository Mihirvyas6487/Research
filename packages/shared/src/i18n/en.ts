export const en = {
  app: {
    name: 'PainRadar',
    tagline: 'Private pain-point mining workspace',
    searchPlaceholder: 'Search items, pain points, notes... (Press /)',
    lastUpdated: 'Last updated',
    logout: 'Sign out',
    themeLight: 'Light mode',
    themeDark: 'Dark mode',
  },
  nav: {
    dashboard: 'Dashboard',
    explore: 'Explore',
    clusters: 'Clusters',
    problemLog: 'Problem Log',
    notifications: 'Notifications',
    sources: 'Sources & Targets',
    manualImport: 'Manual Import',
    settings: 'Settings',
  },
  auth: {
    title: 'Sign in to PainRadar',
    subtitle: 'Private workspace for founders',
    emailLabel: 'Email address',
    passwordLabel: 'Password',
    submit: 'Sign in',
    submitting: 'Signing in...',
    invalidCredentials: 'Invalid email or password.',
    accountLocked: 'Account temporarily locked due to repeated failed attempts.',
    rateLimited: 'Too many login attempts. Please wait before trying again.',
    sessionExpired: 'Your session has expired. Please sign in again.',
  },
  pages: {
    comingSoonTitle: 'Coming in the next module',
    comingSoonDescription:
      'Foundation and workspace authentication are active. This view will be populated as its module is delivered.',
  },
} as const;

export type TranslationDict = typeof en;
