const art={
 pershing:{src:'/testing/assets/pershing-erect.png',alt:'TPG Pershing II with missile erected on its launcher trailer and its M1001 transporter',tall:true},
 beam:{src:'/testing/assets/beam-tan.png',alt:'TPG Beam AREG mobile laser vehicle in tan finish'},
 raider:{src:'/testing/assets/raider.png',alt:'TPG Raider Drone side profile'},
 altay:{src:'/testing/assets/altay-woodland.png',alt:'TPG Altay Tank in Turkish Woodland camouflage'}
};
export const modArt=id=>art[id]||null;
