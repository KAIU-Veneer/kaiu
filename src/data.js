import productsJson from './products.json' with { type: 'json' };

export const DEFAULT_DIMENSION = '2500 x 620 x 0.4mm';

export const COLLECTION_INFO = {
  athens: { tagline: 'Defined lines, natural sophistication', idTagline: 'Garis yang tegas, kecanggihan yang alami' },
  berlin: { tagline: 'Crafted with absolute precision', idTagline: 'Dikerjakan dengan presisi mutlak' },
  cairo: { tagline: 'Design in its purest form', idTagline: 'Desain dalam bentuknya yang paling murni' },
  cannes: { tagline: 'Stillness, shaped in detail', idTagline: 'Ketenangan, dibentuk dalam detail' },
  oslo: { tagline: 'Soft light, Nordic calm', idTagline: 'Cahaya lembut, ketenangan Nordik' },
  zurich: { tagline: 'Traces of silence within the grain', idTagline: 'Jejak keheningan di dalam serat' },
};

/*
 * The veneer catalogue lives in src/products.json, one object per veneer in
 * the order the site lists them. It is plain data so the admin page and its
 * publish script can edit it safely; edit it there, not here.
 *
 * A veneer with "hidden": true stays in the file but leaves the public site:
 * it is out of the listings, the home page, the sitemap and the prerendered
 * pages, and its address shows the not-found page. PRODUCTS is what the site
 * uses; ALL_PRODUCTS also holds the hidden ones, for the admin and the
 * publish script.
 *
 * A few veneers deliberately point at another veneer's photographs, because
 * they are the same sheet carried in two collections. Their downloads are
 * renamed after the product rather than the file (see ProductDetail):
 *   - Cairo Tuscan uses the Cannes Birchwood swatch and sheet;
 *   - Oslo Wavemist Oak uses the Cannes Russet swatch;
 *   - Cannes Russet uses the Oslo Wavemist Oak sheet;
 *   - Cannes Contour Walnut uses the Athens Desert sheet.
 *
 * The JSON is read with an import attribute (top of this file), which both
 * Vite and Node (the build scripts) understand natively.
 */
export const ALL_PRODUCTS = productsJson;
export const PRODUCTS = ALL_PRODUCTS.filter((product) => !product.hidden);

export const PROJECTS = [
  {
    id: 'jln-denpasar-kuningan',
    title: 'Jln. Denpasar, Kuningan',
    location: 'Jalan Denpasar, South Jakarta',
    idLocation: 'Jalan Denpasar, Jakarta Selatan',
    designer: 'MIMIC Concept',
    idDesigner: 'MIMIC Concept',
    room: 'Private Residence',
    idRoom: 'Hunian Pribadi',
    veneers: ['zurich-foresta'],
    // First image leads the project page; the card fades through them all.
    // Sizes are the file's own, so the browser can hold the space before the
    // photograph arrives.
    images: [
      { src: '/assets/projects/jln-denpasar-kuningan/3.webp?v=2', w: 1600, h: 1850 },
      { src: '/assets/projects/jln-denpasar-kuningan/4.webp?v=2', w: 1600, h: 1850 },
      { src: '/assets/projects/jln-denpasar-kuningan/1.webp?v=2', w: 1600, h: 2133 },
      { src: '/assets/projects/jln-denpasar-kuningan/2.webp?v=2', w: 1600, h: 2133 },
      { src: '/assets/projects/jln-denpasar-kuningan/5.webp?v=2', w: 1600, h: 2133 },
      { src: '/assets/projects/jln-denpasar-kuningan/6.webp?v=2', w: 1600, h: 1850 },
    ],
    longDesc: "A children's room off Jalan Denpasar in Kuningan, South Jakarta, fitted out for Mr. L in Foresta paired with pale oak. The green figured veneer carries the wardrobe fronts and the panelling that wraps the lower wall, while the oak is kept for the shelves, the drawer stack and the soft-cornered open box above them. Holding the figure to the lower half of the room lets its pattern read up close, at a child's eye level, without crowding the space.",
    idLongDesc: "Kamar anak di Jalan Denpasar, Kuningan, Jakarta Selatan, dikerjakan untuk Bapak L dengan Foresta yang dipadukan bersama oak pucat. Veneer hijau bercorak ini mengisi pintu lemari dan panel yang melingkupi bagian bawah dinding, sementara oak dipakai untuk rak, laci, dan kotak terbuka bersudut lembut di atasnya. Dengan menahan corak hanya di separuh bawah ruangan, polanya tetap terbaca dari dekat, sejajar pandangan anak, tanpa membuat ruang terasa penuh."
  },
  {
    id: 'teazzi',
    // The home page leads with the veneer itself rather than the shop's sign.
    homeImage: { src: '/assets/projects/teazzi/4.webp', w: 1086, h: 1448 },
    title: 'Teazzi - Ciputra Mall Jakarta',
    location: 'Ciputra Mall Jakarta',
    idLocation: 'Mal Ciputra Jakarta',
    designer: 'LAWWW Design Bureau',
    idDesigner: 'LAWWW Design Bureau',
    room: 'Tea Shop',
    idRoom: 'Kedai Teh',
    veneers: ['zurich-sapphire'],
    images: [
      { src: '/assets/projects/teazzi/1.webp', w: 1448, h: 1086 },
      { src: '/assets/projects/teazzi/2.webp', w: 1086, h: 1448 },
      { src: '/assets/projects/teazzi/3.webp', w: 1086, h: 1448 },
      { src: '/assets/projects/teazzi/4.webp', w: 1086, h: 1448 },
      { src: '/assets/projects/teazzi/5.webp', w: 1448, h: 1086 },
      { src: '/assets/projects/teazzi/6.webp', w: 1086, h: 1448 },
    ],
    longDesc: "At Teazzi's tea shop in Mall Ciputra Jakarta, Sapphire runs across the shopfront, the ceiling of the service area and the planters that edge the seating, its grain reading as fine blue contour lines over every panel. Set against black tile and greenery, that blue is what makes the unit recognisable from across the mall floor.",
    idLongDesc: "Di kedai teh Teazzi di Mall Ciputra Jakarta, Sapphire mengisi bagian depan gerai, plafon area layanan, dan pot tanaman yang membatasi area duduk, dengan seratnya yang terbaca seperti garis kontur biru halus pada setiap panel. Berpadu dengan keramik hitam dan tanaman hijau, warna biru inilah yang membuat gerai ini mudah dikenali dari kejauhan."
  },
  {
    id: 'teazzi-bandung',
    homeImage: { src: '/assets/projects/teazzi-bandung/6.webp', w: 1121, h: 1403 },
    title: 'Teazzi - Bandung',
    location: 'Bandung, West Java',
    idLocation: 'Bandung, Jawa Barat',
    designer: 'LAWWW Design Bureau',
    idDesigner: 'LAWWW Design Bureau',
    room: 'Tea Shop',
    idRoom: 'Kedai Teh',
    veneers: [
      'zurich-sapphire',
      'cairo-pale-tiger-eye',
      'berlin-slate-oak',
      'cannes-golden-walnut',
      'cannes-butter-walnut',
    ],
    images: [
      { src: '/assets/projects/teazzi-bandung/1.webp', w: 1121, h: 1403 },
      { src: '/assets/projects/teazzi-bandung/2.webp', w: 1122, h: 1402 },
      { src: '/assets/projects/teazzi-bandung/3.webp', w: 1122, h: 1402 },
      { src: '/assets/projects/teazzi-bandung/4.webp', w: 1121, h: 1403 },
      { src: '/assets/projects/teazzi-bandung/5.webp', w: 1121, h: 1403 },
      { src: '/assets/projects/teazzi-bandung/6.webp', w: 1121, h: 1403 },
      { src: '/assets/projects/teazzi-bandung/7.webp', w: 1121, h: 1403 },
      { src: '/assets/projects/teazzi-bandung/8.webp', w: 1121, h: 1403 },
      { src: '/assets/projects/teazzi-bandung/9.webp', w: 1121, h: 1403 },
      { src: '/assets/projects/teazzi-bandung/10.webp', w: 1121, h: 1403 },
    ],
    longDesc: "Teazzi's Bandung store takes the brand's blue out of the signage and into the architecture. Sapphire is cut into the blocked wall running the length of the seating bay, where it sits in a loose Mondrian grid beside Pale Tiger Eye, Slate Oak, Golden Walnut and Butter Walnut, and it returns as the projecting ledge along the ordering counter and as the field behind the illuminated cup. Close up its figure reads as fine contour lines drawn across the surface, and that movement is what keeps so saturated a blue from going flat against the four quieter woods.",
    idLongDesc: "Gerai Teazzi di Bandung membawa warna biru merek ini keluar dari papan nama dan masuk ke dalam arsitekturnya. Sapphire mengisi dinding berblok yang memanjang di sepanjang area duduk, berdampingan dengan Pale Tiger Eye, Slate Oak, Golden Walnut, dan Butter Walnut dalam susunan menyerupai grid Mondrian, lalu hadir kembali sebagai bilah menonjol pada meja pemesanan dan sebagai bidang di belakang logo gelas yang menyala. Dilihat dari dekat, seratnya terbaca seperti garis kontur halus yang tergambar di permukaan, dan gerak itulah yang menjaga biru sepekat ini tetap hidup di antara empat kayu yang lebih tenang."
  },
  {
    id: 'skyhouse-bsd',
    homeImage: { src: '/assets/projects/sky/4.webp', w: 1086, h: 1448 },
    title: 'Sky House - BSD City',
    location: 'BSD City, South Tangerang',
    idLocation: 'BSD City, Tangerang Selatan',
    designer: 'MIMIC Concept',
    idDesigner: 'MIMIC Concept',
    room: 'Private Residence',
    idRoom: 'Hunian Pribadi',
    veneers: ['cannes-butter-walnut', 'cannes-oak-burl'],
    images: [
      { src: '/assets/projects/sky/1.webp', w: 1086, h: 1448 },
      { src: '/assets/projects/sky/2.webp', w: 1087, h: 1447 },
      { src: '/assets/projects/sky/3.webp', w: 1087, h: 1447 },
      { src: '/assets/projects/sky/4.webp', w: 1086, h: 1448 },
      { src: '/assets/projects/sky/5.webp', w: 1079, h: 1438 },
      { src: '/assets/projects/sky/6.webp', w: 1600, h: 2133 },
      { src: '/assets/projects/sky/7.webp', w: 1600, h: 2133 },
      { src: '/assets/projects/sky/8.webp', w: 1086, h: 1448 },
      { src: '/assets/projects/sky/9.webp', w: 1500, h: 2000 },
    ],
    longDesc: "A compact apartment at Sky House BSD, where Butter Walnut lines almost every vertical surface: the full-height wardrobe and door fronts, the joinery that wraps the entry, and the turned base of the dining table beneath a curved cove ceiling. Oak Burl appears only once, as a narrow band set into the pale field, and that single stripe of figure is what keeps a room this quiet from going flat.",
    idLongDesc: "Sebuah apartemen ringkas di Sky House BSD, tempat Butter Walnut melapisi hampir seluruh bidang vertikalnya: muka lemari dan pintu setinggi plafon, kabinet yang membungkus area masuk, dan kaki meja makan di bawah plafon melengkung. Oak Burl hadir hanya sekali, sebagai bilah sempit yang disisipkan pada bidang pucat itu, dan satu guratan figur itulah yang menjaga ruang setenang ini agar tidak terasa datar."
  },
  {
    id: 'ssc',
    homeImage: { src: '/assets/projects/ssc/4.webp', w: 1122, h: 1402 },
    title: 'Sahir Sudirman Center',
    location: 'Central Jakarta',
    idLocation: 'Jakarta Pusat',
    designer: 'SATU ARSITEK',
    idDesigner: 'SATU ARSITEK',
    room: 'Office',
    idRoom: 'Kantor',
    veneers: ['athens-cider-oak'],
    images: [
      { src: '/assets/projects/ssc/1.webp', w: 1600, h: 900 },
      { src: '/assets/projects/ssc/2.webp', w: 1122, h: 1402 },
      { src: '/assets/projects/ssc/3.webp', w: 1519, h: 941 },
      { src: '/assets/projects/ssc/4.webp', w: 1122, h: 1402 },
      { src: '/assets/projects/ssc/5.webp', w: 1600, h: 811 },
      { src: '/assets/projects/ssc/6.webp', w: 1122, h: 1402 },
      { src: '/assets/projects/ssc/7.webp', w: 1122, h: 1402 },
      { src: '/assets/projects/ssc/8.webp', w: 1600, h: 900 },
      { src: '/assets/projects/ssc/9.webp', w: 1066, h: 1422 },
      { src: '/assets/projects/ssc/10.webp', w: 1600, h: 900 },
    ],
    longDesc: "An office floor high above Central Jakarta, where Cider Oak carries the warmth through a palette of marble, glass and black steel. It wraps the reception desk, lines the ceiling rafts over the lobby and the boardroom, clads the private offices behind their glazed walls, and returns as the worktops running the length of the open floor. Its grain stays straight and quiet at the scale of a whole storey, and its golden cider tone is what keeps so much stone and glass from reading cold.",
    idLongDesc: "Satu lantai kantor di ketinggian Jakarta Pusat, tempat Cider Oak membawa kehangatan ke dalam palet marmer, kaca, dan baja hitam. Veneer ini membungkus meja resepsionis, melapisi bidang plafon di atas lobi dan ruang rapat, menutup ruang-ruang kerja pribadi di balik dinding kaca, lalu hadir kembali sebagai meja kerja yang memanjang di area terbuka. Seratnya tetap lurus dan tenang pada skala satu lantai penuh, dan nuansa cider keemasannya itulah yang menjaga begitu banyak batu dan kaca agar tidak terasa dingin."
  },
  {
    id: 'pesta-kebun',
    homeImage: { src: '/assets/projects/pesta-kebun/3.webp?v=2', w: 1500, h: 1850 },
    title: 'Pesta Kebun - Blok M',
    location: 'Blok M, South Jakarta',
    idLocation: 'Blok M, Jakarta Selatan',
    designer: 'KAMANATA',
    idDesigner: 'KAMANATA',
    room: 'Restaurant',
    idRoom: 'Restoran',
    veneers: ['zurich-foresta'],
    images: [
      { src: '/assets/projects/pesta-kebun/1.webp?v=2', w: 1500, h: 1850 },
      { src: '/assets/projects/pesta-kebun/2.webp?v=2', w: 1500, h: 1850 },
      { src: '/assets/projects/pesta-kebun/3.webp?v=2', w: 1500, h: 1850 },
      { src: '/assets/projects/pesta-kebun/4.webp?v=2', w: 1500, h: 1850 },
      { src: '/assets/projects/pesta-kebun/5.webp?v=2', w: 1600, h: 1850 },
    ],
    longDesc: "At Pesta Kebun in Blok M, Foresta runs along the planter boxes that frame the dining floor, its olive green sitting between the terracotta pots and the planting they hold. Under the restaurant's warm lighting the veneer's rippled figure reads as a quiet texture, so the room still feels like a garden.",
    idLongDesc: "Di Pesta Kebun, Blok M, Foresta mengisi kotak-kotak tanaman yang membingkai area makan, warna hijau zaitunnya berpadu dengan pot terakota dan tanaman di dalamnya. Di bawah pencahayaan hangat restoran, corak bergelombang veneer ini terbaca sebagai tekstur yang tenang, sehingga ruangan tetap terasa seperti taman."
  },
];

export const SERVICES = [
  { num:'01', title:'Veneer', idTitle:'Veneer', desc:"Veneer from our six collections, chosen with you to suit the project’s palette and specification.", idDesc:"Veneer dari enam koleksi kami, dipilih bersama Anda sesuai palet dan spesifikasi proyek." },
  { num:'02', title:'Panel Fabrication', idTitle:'Fabrikasi Panel', desc:"Veneer applied onto HMR or plywood, creating a ready-to-use surface tailored to your project’s needs.", idDesc:"Veneer diaplikasikan pada HMR atau plywood, menciptakan permukaan siap pakai yang disesuaikan dengan kebutuhan proyek Anda." },
  { num:'03', title:'Natural Finishing', idTitle:'Finishing Alami', desc:"Finished with our water-based, food-grade Hard Oil Wax. Chosen to protect the surface while keeping the natural texture, warmth, and tactile character of the wood intact.", idDesc:"Difinishing dengan Hard Oil Wax berbahan dasar air dan food-grade dari kami. Dipilih untuk melindungi permukaan sambil menjaga tekstur alami, kehangatan, dan karakter taktil kayu tetap utuh." },
  ];

export const FILTER_OPTIONS = [
  { id:'all', label:'All', idLabel:'Semua' },
  { id:'athens', label:'Athens', idLabel:'Athens' },
  { id:'berlin', label:'Berlin', idLabel:'Berlin' },
  { id:'cairo', label:'Cairo', idLabel:'Cairo' },
  { id:'cannes', label:'Cannes', idLabel:'Cannes' },
  { id:'oslo', label:'Oslo', idLabel:'Oslo' },
  { id:'zurich', label:'Zurich', idLabel:'Zurich' },
];
