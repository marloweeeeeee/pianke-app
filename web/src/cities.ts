import { useQuery } from "@tanstack/react-query";
type City = [
  rank: number,
  name: string,
  latin: string,
  lat: number,
  lon: number,
];
export function useCities() {
  return useQuery({
    queryKey: ["cities"],
    staleTime: Infinity,
    queryFn: async (): Promise<City[]> => {
      const r = await fetch("/assets/cities.json");
      if (!r.ok) throw new Error("地点数据读取失败");
      return r.json();
    },
  });
}
