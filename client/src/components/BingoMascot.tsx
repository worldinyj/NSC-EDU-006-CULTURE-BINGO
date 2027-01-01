/** Decorative BINGO artwork, never feedback on an individual's performance. */
export type MascotPose = 'welcome' | 'explain' | 'thinking' | 'celebrate' | 'reflection' | 'encouraging';
export function BingoMascot({pose,compact=false}:{pose:MascotPose;compact?:boolean}){
  return (
    <span className={`bingo-mascot bingo-mascot--${pose}${compact?' bingo-mascot--compact':''}`} aria-hidden="true" data-mascot-pose={pose}>
      <img src={`/mascot/${pose}.webp`} alt="" width={144} height={144} decoding="async" draggable={false} onError={e=>{e.currentTarget.style.visibility='hidden';}} />
    </span>
  );
}

/** Decorative world props, kept outside QR, game board and timed actions. */
export function BingoWorldProps(){
  return <span className="bingo-world-props" aria-hidden="true"><img src="/mascot/world-props.webp" alt="" width={88} height={88} decoding="async" draggable={false} onError={e=>{e.currentTarget.style.visibility='hidden';}} /></span>;
}
