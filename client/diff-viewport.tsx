import { ScrollView } from "@getpaseo/plugin/client/ui";
import { useMemo, useState, type ReactNode } from "react";
import { useWindowDimensions, View } from "react-native";

export function DiffViewport({ count, text, split = false, children }: {
  count: number;
  text: string;
  split?: boolean;
  children: (index: number) => ReactNode;
}) {
  const { fontScale } = useWindowDimensions();
  const rowHeight = Math.ceil(22 * Math.max(1, fontScale));
  const height = Math.min(380, count * rowHeight);
  const visible = Math.ceil(height / rowHeight) + 1;
  const [first, setFirst] = useState(0);
  const start = Math.max(0, Math.min(first, count - visible) - visible);
  const end = Math.min(count, start + visible * 3);
  const columns = useMemo(() => {
    let widest = 0;
    let column = 0;
    for (const char of text) {
      if (char === "\n") {
        widest = Math.max(column, widest);
        column = 0;
      } else {
        column += char === "\t" ? 8 - column % 8 : char.codePointAt(0)! > 255 ? 2 : 1;
      }
    }
    return Math.max(column, widest);
  }, [text]);
  const lineWidth = columns * 8 * Math.max(1, fontScale);
  const width = split ? Math.max(320, lineWidth + 64) * 2 : lineWidth + 108;
  return (
    <ScrollView style={{ height, flexGrow: 0 }} nestedScrollEnabled scrollEventThrottle={16}
      onScroll={event => setFirst(Math.floor(event.nativeEvent.contentOffset.y / rowHeight))}>
      <View style={{ height: start * rowHeight }} />
      <ScrollView horizontal contentContainerStyle={{ minWidth: "100%" }}>
        <View style={{ minWidth: width, flexGrow: 1 }}>
          {Array.from({ length: end - start }, (_, offset) => {
            const index = start + offset;
            return <View key={index} style={{ height: rowHeight }}>{children(index)}</View>;
          })}
        </View>
      </ScrollView>
      <View style={{ height: (count - end) * rowHeight }} />
    </ScrollView>
  );
}
