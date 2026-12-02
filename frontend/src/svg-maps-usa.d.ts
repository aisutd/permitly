declare module "@svg-maps/usa" {
  const usaMap: {
    label: string;
    viewBox: string;
    locations: { id: string; name: string; path: string }[];
  };
  export default usaMap;
}