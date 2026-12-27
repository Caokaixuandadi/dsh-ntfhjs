import type { CSSProperties, ReactNode } from 'react';
import type { BadgeDisplay, Tone, UiError } from './types.js';
/** 语义徽标：颜色之外始终带文字，不靠颜色单独传达状态。 */
export declare function ToneBadge({ display, title }: {
    display: BadgeDisplay;
    title?: string;
}): import("react").JSX.Element;
export declare function cardStyle(extra?: CSSProperties): CSSProperties;
export declare function actionButtonStyle(kind?: 'primary' | 'secondary' | 'link'): CSSProperties;
export declare function SectionTitle({ children, right }: {
    children: ReactNode;
    right?: ReactNode;
}): import("react").JSX.Element;
/** 需要用户注意的说明/警告/错误块；role 区分普通说明（status）与错误（alert）。 */
export declare function Notice({ tone, children, }: {
    tone: Tone;
    children: ReactNode;
}): import("react").JSX.Element;
export declare function ErrorDetails({ error, what }: {
    error: UiError;
    what: string;
}): import("react").JSX.Element;
export declare function mutedText(extra?: CSSProperties): CSSProperties;
export declare function EmptyHint({ children }: {
    children: ReactNode;
}): import("react").JSX.Element;
