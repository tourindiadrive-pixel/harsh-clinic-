export interface ViewportDefinition {
  name: string;
  widthPx: number;
  category: 'mobile' | 'tablet' | 'desktop';
  minTouchTargetPx: number;
  expectedContainerPaddingPx: number;
  usableContentWidthPx: number;
}

export const TARGET_VIEWPORTS: readonly ViewportDefinition[] = [
  {
    name: 'mobile-compact',
    widthPx: 320,
    category: 'mobile',
    minTouchTargetPx: 44,
    expectedContainerPaddingPx: 16,
    usableContentWidthPx: 288,
  },
  {
    name: 'mobile-standard',
    widthPx: 375,
    category: 'mobile',
    minTouchTargetPx: 44,
    expectedContainerPaddingPx: 16,
    usableContentWidthPx: 343,
  },
  {
    name: 'mobile-modern',
    widthPx: 390,
    category: 'mobile',
    minTouchTargetPx: 44,
    expectedContainerPaddingPx: 16,
    usableContentWidthPx: 358,
  },
  {
    name: 'tablet-portrait',
    widthPx: 768,
    category: 'tablet',
    minTouchTargetPx: 44,
    expectedContainerPaddingPx: 24,
    usableContentWidthPx: 720,
  },
  {
    name: 'desktop-standard',
    widthPx: 1024,
    category: 'desktop',
    minTouchTargetPx: 36,
    expectedContainerPaddingPx: 32,
    usableContentWidthPx: 960,
  },
  {
    name: 'desktop-wide',
    widthPx: 1440,
    category: 'desktop',
    minTouchTargetPx: 36,
    expectedContainerPaddingPx: 32,
    usableContentWidthPx: 1280, // Clamped to max-w-[1280px]
  },
] as const;

export function evaluateViewportLayout(widthPx: number): {
  category: 'mobile' | 'tablet' | 'desktop';
  isMobile: boolean;
  navMode: 'drawer' | 'inline';
  cardColumns: number;
  clampedContentWidthPx: number;
  minTouchTargetPx: number;
} {
  if (widthPx < 768) {
    return {
      category: 'mobile',
      isMobile: true,
      navMode: 'drawer',
      cardColumns: 1,
      clampedContentWidthPx: Math.max(288, widthPx - 32),
      minTouchTargetPx: 44,
    };
  }

  if (widthPx < 1024) {
    return {
      category: 'tablet',
      isMobile: false,
      navMode: 'inline',
      cardColumns: 2,
      clampedContentWidthPx: widthPx - 48,
      minTouchTargetPx: 44,
    };
  }

  return {
    category: 'desktop',
    isMobile: false,
    navMode: 'inline',
    cardColumns: 3,
    clampedContentWidthPx: Math.min(1280, widthPx - 64),
    minTouchTargetPx: 36,
  };
}
