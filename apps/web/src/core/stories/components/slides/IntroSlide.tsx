/** Статус — Active. */
import type { Slide } from "../../types";
import { getWeekSeason } from "../../weekSeason";
import { Landscape } from "./Landscape";
import "./cover.css";
export function IntroSlide({ slide }: { slide: Slide }) {
  const week = getWeekSeason(slide.weekKey);
  return (
    <div className="ws-cover" data-season={week?.season ?? "neutral"}>
      <div className="ws-plate">
        <div className="ws-copy">
          <h2>Твій тиждень</h2>
          {slide.weekRange && <p className="ws-period">{slide.weekRange}</p>}
        </div>
        <div className="ws-picture" aria-hidden="true">
          <Landscape week={week} />
        </div>
      </div>
    </div>
  );
}
