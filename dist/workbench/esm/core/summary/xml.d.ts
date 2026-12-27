/**
 * 面向 OOXML 的极小 XML 读取器：只要元素、属性、文本。
 * 不校验 DTD、不做命名空间解析（本地名按最后一个冒号截取），不支持外部实体；
 * 遇到不合法结构直接抛 SUMMARY_INVALID，不尝试“尽量猜”。
 */
export interface XmlElement {
    name: string;
    local: string;
    attrs: Record<string, string>;
    children: XmlElement[];
    /** 直接子文本（已解码实体）。 */
    text: string;
}
export declare function decodeXmlText(raw: string): string;
export declare function parseXml(source: string): XmlElement;
/** 按属性本地名取第一个值（例如 r:id 用 'id' 取）。 */
export declare function attribute(element: XmlElement, local: string): string | undefined;
export declare function childElements(element: XmlElement, local: string): XmlElement[];
export declare function firstChild(element: XmlElement, local: string): XmlElement | undefined;
/** 深度优先查找所有指定本地名的后代（不含自身）。 */
export declare function descendants(element: XmlElement, local: string): XmlElement[];
/**
 * 取一段“富文本/字符串项”里所有 <t> 的内容：共享字符串 <si>、内联字符串 <is> 通用。
 * 跳过日文注音 <rPh>，保留 <r><t> 各段顺序。
 */
export declare function collectTextRuns(container: XmlElement): string;
