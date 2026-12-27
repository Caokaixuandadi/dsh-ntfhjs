import type { RoomSheetReviewFields } from '../../contracts/index.js';
/**
 * 口径警告明细：逐条展示 message 和来源含义，evidence / 技术 code 可展开查看。
 * 只负责展示，不提供“忽略警告”或“标记已确认”的入口。
 */
export declare function SheetReviewNotice({ review, heading, }: {
    review: RoomSheetReviewFields | null | undefined;
    heading?: string;
}): import("react").JSX.Element | null;
