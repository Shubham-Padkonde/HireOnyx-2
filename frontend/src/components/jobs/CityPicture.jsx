import { cities, knownPlace } from '../../lib/places';

export default function CityPicture({ city }) {
  const index = cities.indexOf(knownPlace(city));
  // The contact sheet has two columns and four rows. Overscan hides the seams.
  return (
    <span className="hx-picture" aria-hidden="true">
      {index < 0
        ? <img loading="lazy" className="hx-team" alt="" src="/images/team.webp" />
        : <img loading="lazy" className="hx-sheet" src="/images/places.webp" alt=""
            style={{ '--crop': -1 - (index % 2) * 102 + '%', left: -19 - (index % 2) * 138 + '%', top: -1 - Math.floor(index / 2) * 102 + '%' }} />}
    </span>
  );
}
