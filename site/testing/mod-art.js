const art={
 pershing:{src:'/testing/assets/pershing.png',alt:'TPG Pershing II launcher trailer with missile in transport position'},
 beam:{src:'/testing/assets/beam-tan.png',alt:'TPG Beam AREG mobile laser vehicle in tan finish'},
 raider:{src:'/testing/assets/raider.png',alt:'TPG Raider Drone side profile'},
 altay:{src:'/testing/assets/altay-woodland.png',alt:'TPG Altay Tank in Turkish Woodland camouflage'}
};
export const modArt=id=>art[id]||null;
