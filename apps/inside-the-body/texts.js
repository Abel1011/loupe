// Inside the Body: every text a phone shows, in English, Spanish, Portuguese and French.
// The `language` Feature picks each phone's language; the App looks its texts up here, with
// English as the fallback (logic.js textFor and partText). The screen is shared, so its own
// labels are in English, and it names the languages being read in their own language.

/** The languages of the picker, in its order (the `language` Feature's default list). */
export const LANGUAGES = Object.freeze([['en', 'EN'], ['es', 'ES'], ['pt', 'PT'], ['fr', 'FR']]);

/** Each language's name in that language, for the screen's list of languages being read. */
export const LANGUAGE_NAMES = Object.freeze({ en: 'English', es: 'Español', pt: 'Português', fr: 'Français' });

/** The phone's own texts: the rail's choices and the hint. */
export const UI = Object.freeze({
  en: { auto: 'Auto', muscles: 'Muscles', vessels: 'Blood', organs: 'Organs', nerves: 'Nerves', bones: 'Bones', hintMove: 'Move closer to go deeper', hintTap: 'Tap a part to read about it' },
  es: { auto: 'Auto', muscles: 'Músculos', vessels: 'Sangre', organs: 'Órganos', nerves: 'Nervios', bones: 'Huesos', hintMove: 'Acércate para ver más adentro', hintTap: 'Toca una parte para leer sobre ella' },
  pt: { auto: 'Auto', muscles: 'Músculos', vessels: 'Sangue', organs: 'Órgãos', nerves: 'Nervos', bones: 'Ossos', hintMove: 'Aproxime-se para ver mais fundo', hintTap: 'Toque numa parte para ler sobre ela' },
  fr: { auto: 'Auto', muscles: 'Muscles', vessels: 'Sang', organs: 'Organes', nerves: 'Nerfs', bones: 'Os', hintMove: 'Approchez-vous pour voir plus profond', hintTap: 'Touchez une partie pour en savoir plus' },
});

/** The screen's labels (shared by the whole class, in English). */
export const SCREEN = Object.freeze({
  title: 'Inside the Body',
  intro: ['Point your phone at the body.', 'Move it closer to go deeper:'],
  layers: { muscles: 'Muscles', vessels: 'Blood vessels', organs: 'Organs', nerves: 'Nerves', bones: 'Bones' },
  far: 'far',
  near: 'very close',
  tap: 'Tap a part on your phone to read about it.',
  readIn: 'Being read in:',
  nobody: 'No phone yet: scan the QR code.',
});

/** Each part's [name, one-line fact] per language, by part id (54 parts). */
export const PARTS = Object.freeze({
  sternocleidomastoid: {
    en: ['Sternocleidomastoid', 'Turns and tilts the head.'],
    es: ['Esternocleidomastoideo', 'Gira e inclina la cabeza.'],
    pt: ['Esternocleidomastóideo', 'Gira e inclina a cabeça.'],
    fr: ['Sterno-cléido-mastoïdien', 'Tourne et incline la tête.'],
  },
  trapezius: {
    en: ['Trapezius', 'Lifts and holds the shoulders; most of it is on the back.'],
    es: ['Trapecio', 'Levanta y sostiene los hombros; casi todo está en la espalda.'],
    pt: ['Trapézio', 'Levanta e sustenta os ombros; a maior parte fica nas costas.'],
    fr: ['Trapèze', 'Soulève et tient les épaules ; il est surtout dans le dos.'],
  },
  pectoralis: {
    en: ['Pectoralis major', 'Moves the arm across the chest, as when you push something.'],
    es: ['Pectoral mayor', 'Lleva el brazo hacia el pecho, como al empujar algo.'],
    pt: ['Peitoral maior', 'Leva o braço em direção ao peito, como ao empurrar algo.'],
    fr: ['Grand pectoral', 'Ramène le bras vers la poitrine, comme pour pousser.'],
  },
  deltoid: {
    en: ['Deltoid', 'Lifts the arm to the front, to the side and back.'],
    es: ['Deltoides', 'Levanta el brazo hacia adelante, al costado y atrás.'],
    pt: ['Deltoide', 'Levanta o braço para a frente, para o lado e para trás.'],
    fr: ['Deltoïde', 'Lève le bras vers l’avant, sur le côté et vers l’arrière.'],
  },
  biceps: {
    en: ['Biceps brachii', 'Bends the elbow and turns the palm up.'],
    es: ['Bíceps braquial', 'Dobla el codo y gira la palma hacia arriba.'],
    pt: ['Bíceps braquial', 'Dobra o cotovelo e vira a palma para cima.'],
    fr: ['Biceps brachial', 'Plie le coude et tourne la paume vers le haut.'],
  },
  forearmFlexors: {
    en: ['Forearm flexors', 'Bend the wrist and the fingers (gripping).'],
    es: ['Flexores del antebrazo', 'Doblan la muñeca y los dedos (para agarrar).'],
    pt: ['Flexores do antebraço', 'Dobram o pulso e os dedos (para agarrar).'],
    fr: ['Fléchisseurs de l’avant-bras', 'Plient le poignet et les doigts (pour saisir).'],
  },
  rectusAbdominis: {
    en: ['Rectus abdominis', 'The "six-pack": bends the trunk forward.'],
    es: ['Recto abdominal', 'Los "cuadritos": doblan el tronco hacia adelante.'],
    pt: ['Reto abdominal', 'O "tanquinho": dobra o tronco para a frente.'],
    fr: ['Grand droit de l’abdomen', 'Les "tablettes" : plient le tronc vers l’avant.'],
  },
  externalOblique: {
    en: ['External oblique', 'Twists the trunk and bends it to the side.'],
    es: ['Oblicuo externo', 'Gira el tronco y lo inclina hacia un lado.'],
    pt: ['Oblíquo externo', 'Gira o tronco e o inclina para o lado.'],
    fr: ['Oblique externe', 'Fait tourner le tronc et l’incline sur le côté.'],
  },
  quadriceps: {
    en: ['Quadriceps', 'Four muscles in the front of the thigh that straighten the knee.'],
    es: ['Cuádriceps', 'Cuatro músculos al frente del muslo que estiran la rodilla.'],
    pt: ['Quadríceps', 'Quatro músculos na frente da coxa que esticam o joelho.'],
    fr: ['Quadriceps', 'Quatre muscles à l’avant de la cuisse qui tendent le genou.'],
  },
  sartorius: {
    en: ['Sartorius', 'The longest muscle in the body; it crosses the hip and the knee.'],
    es: ['Sartorio', 'El músculo más largo del cuerpo; cruza la cadera y la rodilla.'],
    pt: ['Sartório', 'O músculo mais longo do corpo; cruza o quadril e o joelho.'],
    fr: ['Sartorius', 'Le muscle le plus long du corps ; il croise la hanche et le genou.'],
  },
  tibialisAnterior: {
    en: ['Tibialis anterior', 'Lifts the front of the foot when you walk.'],
    es: ['Tibial anterior', 'Levanta la punta del pie al caminar.'],
    pt: ['Tibial anterior', 'Levanta a ponta do pé ao caminhar.'],
    fr: ['Tibial antérieur', 'Relève l’avant du pied quand on marche.'],
  },
  calf: {
    en: ['Calf (gastrocnemius)', 'Lifts the heel: you use it to stand on tiptoe, walk and jump.'],
    es: ['Gemelos', 'Levantan el talón: para ponerte de puntillas, caminar y saltar.'],
    pt: ['Gastrocnêmio', 'Levanta o calcanhar: para ficar na ponta dos pés, andar e pular.'],
    fr: ['Mollet (gastrocnémien)', 'Soulève le talon : pour se mettre sur la pointe des pieds, marcher et sauter.'],
  },
  rightKidney: {
    en: ['Right kidney', 'Kidneys filter the blood and make urine. They sit at the back of the belly.'],
    es: ['Riñón derecho', 'Los riñones filtran la sangre y producen la orina.'],
    pt: ['Rim direito', 'Os rins filtram o sangue e produzem a urina.'],
    fr: ['Rein droit', 'Les reins filtrent le sang et fabriquent l’urine.'],
  },
  leftKidney: {
    en: ['Left kidney', 'Kidneys filter the blood and make urine. They sit at the back of the belly, the left a bit higher.'],
    es: ['Riñón izquierdo', 'Filtra la sangre y produce orina; está un poco más arriba que el derecho.'],
    pt: ['Rim esquerdo', 'Filtra o sangue e produz urina; fica um pouco mais alto que o direito.'],
    fr: ['Rein gauche', 'Filtre le sang et fabrique l’urine ; il est un peu plus haut que le droit.'],
  },
  pancreas: {
    en: ['Pancreas', 'Makes digestive enzymes and the hormones insulin and glucagon.'],
    es: ['Páncreas', 'Produce enzimas digestivas y las hormonas insulina y glucagón.'],
    pt: ['Pâncreas', 'Produz enzimas digestivas e os hormônios insulina e glucagon.'],
    fr: ['Pancréas', 'Produit des enzymes digestives et les hormones insuline et glucagon.'],
  },
  largeIntestine: {
    en: ['Large intestine', 'About 1.5 m long. Absorbs water and salts and forms stool.'],
    es: ['Intestino grueso', 'Mide 1,5 m. Absorbe agua y sales y forma las heces.'],
    pt: ['Intestino grosso', 'Mede 1,5 m. Absorve água e sais e forma as fezes.'],
    fr: ['Gros intestin', 'Long de 1,5 m. Il absorbe l’eau et les sels et forme les selles.'],
  },
  smallIntestine: {
    en: ['Small intestine', 'About 6 m long, folded up. Most nutrients are absorbed here.'],
    es: ['Intestino delgado', 'Mide unos 6 m, plegado. Aquí se absorben casi todos los nutrientes.'],
    pt: ['Intestino delgado', 'Mede cerca de 6 m, dobrado. Aqui se absorve a maior parte dos nutrientes.'],
    fr: ['Intestin grêle', 'Environ 6 m, replié. C’est là que la plupart des nutriments sont absorbés.'],
  },
  bladder: {
    en: ['Bladder', 'Stores urine until it is released.'],
    es: ['Vejiga', 'Guarda la orina hasta que se expulsa.'],
    pt: ['Bexiga', 'Armazena a urina até ser eliminada.'],
    fr: ['Vessie', 'Stocke l’urine jusqu’à ce qu’elle soit évacuée.'],
  },
  liver: {
    en: ['Liver', 'The largest internal organ. It filters the blood, stores energy and makes bile.'],
    es: ['Hígado', 'El órgano interno más grande. Filtra la sangre, guarda energía y produce bilis.'],
    pt: ['Fígado', 'O maior órgão interno. Filtra o sangue, armazena energia e produz bile.'],
    fr: ['Foie', 'Le plus grand organe interne. Il filtre le sang, stocke l’énergie et fabrique la bile.'],
  },
  gallbladder: {
    en: ['Gallbladder', 'Stores the bile made by the liver and squeezes it out to digest fats.'],
    es: ['Vesícula biliar', 'Guarda la bilis del hígado y la libera para digerir las grasas.'],
    pt: ['Vesícula biliar', 'Armazena a bile do fígado e a libera para digerir as gorduras.'],
    fr: ['Vésicule biliaire', 'Stocke la bile du foie et la libère pour digérer les graisses.'],
  },
  stomach: {
    en: ['Stomach', 'Mixes food with acid and enzymes and starts digesting proteins.'],
    es: ['Estómago', 'Mezcla la comida con ácido y enzimas y empieza a digerir las proteínas.'],
    pt: ['Estômago', 'Mistura o alimento com ácido e enzimas e começa a digerir as proteínas.'],
    fr: ['Estomac', 'Mélange les aliments avec l’acide et les enzymes et commence à digérer les protéines.'],
  },
  spleen: {
    en: ['Spleen', 'Filters the blood and helps the body fight infections.'],
    es: ['Bazo', 'Filtra la sangre y ayuda a combatir las infecciones.'],
    pt: ['Baço', 'Filtra o sangue e ajuda a combater infecções.'],
    fr: ['Rate', 'Filtre le sang et aide à lutter contre les infections.'],
  },
  rightLung: {
    en: ['Right lung', 'Takes oxygen into the blood and lets carbon dioxide out. The right lung has 3 lobes.'],
    es: ['Pulmón derecho', 'Lleva oxígeno a la sangre y saca el dióxido de carbono. Tiene 3 lóbulos.'],
    pt: ['Pulmão direito', 'Leva oxigênio ao sangue e elimina o gás carbônico. Tem 3 lobos.'],
    fr: ['Poumon droit', 'Fait passer l’oxygène dans le sang et rejette le CO₂. Il a 3 lobes.'],
  },
  leftLung: {
    en: ['Left lung', 'Smaller than the right one (2 lobes), to make room for the heart.'],
    es: ['Pulmón izquierdo', 'Más pequeño (2 lóbulos), para dejar espacio al corazón.'],
    pt: ['Pulmão esquerdo', 'Menor (2 lobos), para dar espaço ao coração.'],
    fr: ['Poumon gauche', 'Plus petit (2 lobes), pour laisser la place au cœur.'],
  },
  heart: {
    en: ['Heart', 'A muscle that pumps blood through the whole body, about 60–100 beats a minute at rest.'],
    es: ['Corazón', 'Un músculo que bombea sangre a todo el cuerpo, 60 a 100 latidos por minuto en reposo.'],
    pt: ['Coração', 'Um músculo que bombeia sangue para todo o corpo, 60 a 100 batidas por minuto em repouso.'],
    fr: ['Cœur', 'Un muscle qui pompe le sang dans tout le corps, 60 à 100 battements par minute au repos.'],
  },
  trachea: {
    en: ['Trachea', 'The windpipe: carries air from the throat to the lungs, where it splits into two bronchi.'],
    es: ['Tráquea', 'Lleva el aire de la garganta a los pulmones, donde se divide en dos bronquios.'],
    pt: ['Traqueia', 'Leva o ar da garganta aos pulmões, onde se divide em dois brônquios.'],
    fr: ['Trachée', 'Conduit l’air de la gorge aux poumons, où elle se divise en deux bronches.'],
  },
  brain: {
    en: ['Brain', 'Controls thought, memory, senses and movement. It weighs about 1.4 kg in an adult.'],
    es: ['Cerebro', 'Controla el pensamiento, la memoria, los sentidos y el movimiento. Pesa unos 1,4 kg.'],
    pt: ['Cérebro', 'Controla o pensamento, a memória, os sentidos e o movimento. Pesa cerca de 1,4 kg.'],
    fr: ['Cerveau', 'Contrôle la pensée, la mémoire, les sens et le mouvement. Il pèse environ 1,4 kg.'],
  },
  skull: {
    en: ['Skull', 'Protects the brain. The lower jaw (mandible) is the only skull bone that moves.'],
    es: ['Cráneo', 'Protege el cerebro. La mandíbula es el único hueso del cráneo que se mueve.'],
    pt: ['Crânio', 'Protege o cérebro. A mandíbula é o único osso do crânio que se move.'],
    fr: ['Crâne', 'Protège le cerveau. La mâchoire inférieure est le seul os du crâne qui bouge.'],
  },
  spine: {
    en: ['Spine', '33 vertebrae, some of them fused, protect the spinal cord and hold you upright.'],
    es: ['Columna vertebral', '33 vértebras, algunas fusionadas, protegen la médula y te mantienen erguido.'],
    pt: ['Coluna vertebral', '33 vértebras, algumas fundidas, protegem a medula e mantêm você em pé.'],
    fr: ['Colonne vertébrale', '33 vertèbres, certaines soudées, protègent la moelle et vous tiennent droit.'],
  },
  clavicle: {
    en: ['Clavicle', 'The collarbone: joins the arm to the trunk. One of the most often broken bones.'],
    es: ['Clavícula', 'Une el brazo al tronco. Es uno de los huesos que más se rompen.'],
    pt: ['Clavícula', 'Liga o braço ao tronco. É um dos ossos que mais se quebram.'],
    fr: ['Clavicule', 'Relie le bras au tronc. C’est l’un des os les plus souvent cassés.'],
  },
  sternum: {
    en: ['Sternum', 'The breastbone: most ribs join it at the front.'],
    es: ['Esternón', 'El hueso del pecho: la mayoría de las costillas se unen a él.'],
    pt: ['Esterno', 'O osso do peito: a maioria das costelas se liga a ele.'],
    fr: ['Sternum', 'L’os de la poitrine : la plupart des côtes s’y rattachent.'],
  },
  ribs: {
    en: ['Ribs', '12 pairs of ribs protect the heart and the lungs.'],
    es: ['Costillas', '12 pares de costillas protegen el corazón y los pulmones.'],
    pt: ['Costelas', '12 pares de costelas protegem o coração e os pulmões.'],
    fr: ['Côtes', '12 paires de côtes protègent le cœur et les poumons.'],
  },
  pelvis: {
    en: ['Pelvis', 'Carries the weight of the upper body and protects the bladder.'],
    es: ['Pelvis', 'Sostiene el peso del tronco y protege la vejiga.'],
    pt: ['Pelve', 'Sustenta o peso do tronco e protege a bexiga.'],
    fr: ['Bassin', 'Porte le poids du haut du corps et protège la vessie.'],
  },
  humerus: {
    en: ['Humerus', 'The upper-arm bone, from the shoulder to the elbow.'],
    es: ['Húmero', 'El hueso del brazo, del hombro al codo.'],
    pt: ['Úmero', 'O osso do braço, do ombro ao cotovelo.'],
    fr: ['Humérus', 'L’os du bras, de l’épaule au coude.'],
  },
  radiusUlna: {
    en: ['Radius and ulna', 'The two forearm bones. The radius turns around the ulna to rotate your hand.'],
    es: ['Radio y cúbito', 'Los dos huesos del antebrazo. El radio gira sobre el cúbito para rotar la mano.'],
    pt: ['Rádio e ulna', 'Os dois ossos do antebraço. O rádio gira em torno da ulna para virar a mão.'],
    fr: ['Radius et cubitus', 'Les deux os de l’avant-bras. Le radius tourne autour du cubitus pour tourner la main.'],
  },
  hand: {
    en: ['Hand', 'Each hand has 27 bones: 8 in the wrist, 5 in the palm and 14 in the fingers.'],
    es: ['Mano', 'Cada mano tiene 27 huesos: 8 en la muñeca, 5 en la palma y 14 en los dedos.'],
    pt: ['Mão', 'Cada mão tem 27 ossos: 8 no punho, 5 na palma e 14 nos dedos.'],
    fr: ['Main', 'Chaque main a 27 os : 8 au poignet, 5 dans la paume et 14 dans les doigts.'],
  },
  femur: {
    en: ['Femur', 'The thigh bone: the longest and strongest bone in the body.'],
    es: ['Fémur', 'El hueso del muslo: el más largo y fuerte del cuerpo.'],
    pt: ['Fêmur', 'O osso da coxa: o mais longo e forte do corpo.'],
    fr: ['Fémur', 'L’os de la cuisse : le plus long et le plus solide du corps.'],
  },
  patella: {
    en: ['Patella', 'The kneecap: protects the front of the knee joint.'],
    es: ['Rótula', 'Protege la parte de adelante de la rodilla.'],
    pt: ['Patela', 'Protege a frente da articulação do joelho.'],
    fr: ['Rotule', 'Protège l’avant de l’articulation du genou.'],
  },
  tibiaFibula: {
    en: ['Tibia and fibula', 'The shin bones. The tibia carries most of the weight.'],
    es: ['Tibia y peroné', 'Los huesos de la pierna. La tibia carga casi todo el peso.'],
    pt: ['Tíbia e fíbula', 'Os ossos da perna. A tíbia suporta quase todo o peso.'],
    fr: ['Tibia et péroné', 'Les os de la jambe. Le tibia porte presque tout le poids.'],
  },
  foot: {
    en: ['Foot', 'Each foot has 26 bones.'],
    es: ['Pie', 'Cada pie tiene 26 huesos.'],
    pt: ['Pé', 'Cada pé tem 26 ossos.'],
    fr: ['Pied', 'Chaque pied a 26 os.'],
  },
  aorta: {
    en: ['Aorta', 'The largest artery: it carries oxygen-rich blood from the heart to the whole body.'],
    es: ['Aorta', 'La arteria más grande: lleva sangre con oxígeno del corazón a todo el cuerpo.'],
    pt: ['Aorta', 'A maior artéria: leva sangue rico em oxigênio do coração para todo o corpo.'],
    fr: ['Aorte', 'La plus grande artère : elle porte le sang riche en oxygène du cœur à tout le corps.'],
  },
  venaeCavae: {
    en: ['Venae cavae', 'The two biggest veins: they bring blood back to the heart from the upper and lower body.'],
    es: ['Venas cavas', 'Las dos venas más grandes: devuelven la sangre al corazón desde la parte alta y baja del cuerpo.'],
    pt: ['Veias cavas', 'As duas maiores veias: trazem o sangue de volta ao coração das partes superior e inferior do corpo.'],
    fr: ['Veines caves', 'Les deux plus grosses veines : elles ramènent le sang au cœur depuis le haut et le bas du corps.'],
  },
  carotids: {
    en: ['Carotid arteries', 'They carry blood up the neck to the brain and the face. You feel your pulse here.'],
    es: ['Arterias carótidas', 'Llevan la sangre por el cuello al cerebro y la cara. Aquí se siente el pulso.'],
    pt: ['Artérias carótidas', 'Levam o sangue pelo pescoço ao cérebro e ao rosto. Aqui se sente o pulso.'],
    fr: ['Artères carotides', 'Elles montent le sang par le cou vers le cerveau et le visage. On y sent le pouls.'],
  },
  jugulars: {
    en: ['Jugular veins', 'They drain the blood from the head and the neck back towards the heart.'],
    es: ['Venas yugulares', 'Devuelven la sangre de la cabeza y el cuello hacia el corazón.'],
    pt: ['Veias jugulares', 'Drenam o sangue da cabeça e do pescoço de volta ao coração.'],
    fr: ['Veines jugulaires', 'Elles ramènent le sang de la tête et du cou vers le cœur.'],
  },
  armArteries: {
    en: ['Arm arteries', 'The subclavian, brachial and radial arteries. The radial one is where you take the pulse at the wrist.'],
    es: ['Arterias del brazo', 'Subclavia, braquial y radial. En la radial se toma el pulso de la muñeca.'],
    pt: ['Artérias do braço', 'Subclávia, braquial e radial. Na radial se mede o pulso do punho.'],
    fr: ['Artères du bras', 'Sous-clavière, brachiale et radiale. On prend le pouls du poignet sur la radiale.'],
  },
  armVeins: {
    en: ['Arm veins', 'Blood comes back from the hand to the heart. The veins at the elbow are used for blood tests.'],
    es: ['Venas del brazo', 'La sangre vuelve de la mano al corazón. Las del codo se usan para los análisis de sangre.'],
    pt: ['Veias do braço', 'O sangue volta da mão ao coração. As do cotovelo são usadas para exames de sangue.'],
    fr: ['Veines du bras', 'Le sang revient de la main au cœur. Celles du coude servent aux prises de sang.'],
  },
  legArteries: {
    en: ['Leg arteries', 'The iliac and femoral arteries take blood down to the legs and feet.'],
    es: ['Arterias de la pierna', 'Las ilíacas y femorales llevan la sangre a las piernas y los pies.'],
    pt: ['Artérias da perna', 'As ilíacas e femorais levam o sangue às pernas e aos pés.'],
    fr: ['Artères de la jambe', 'Les iliaques et fémorales descendent le sang vers les jambes et les pieds.'],
  },
  legVeins: {
    en: ['Leg veins', 'They push blood back up against gravity, helped by valves and by the calf muscles.'],
    es: ['Venas de la pierna', 'Empujan la sangre hacia arriba contra la gravedad, con válvulas y la ayuda de los gemelos.'],
    pt: ['Veias da perna', 'Empurram o sangue para cima contra a gravidade, com válvulas e a ajuda da panturrilha.'],
    fr: ['Veines de la jambe', 'Elles remontent le sang contre la gravité, grâce à des valvules et aux mollets.'],
  },
  heartPump: {
    en: ['Heart', 'It pumps about 5 litres of blood a minute: the left side to the body, the right side to the lungs.'],
    es: ['Corazón', 'Bombea unos 5 litros de sangre por minuto: el lado izquierdo al cuerpo, el derecho a los pulmones.'],
    pt: ['Coração', 'Bombeia cerca de 5 litros de sangue por minuto: o lado esquerdo para o corpo, o direito para os pulmões.'],
    fr: ['Cœur', 'Il pompe environ 5 litres de sang par minute : le côté gauche vers le corps, le droit vers les poumons.'],
  },
  brainSignals: {
    en: ['Brain', 'About 86 billion neurons. It sends and receives signals through the spinal cord and the nerves.'],
    es: ['Cerebro', 'Unos 86 mil millones de neuronas. Envía y recibe señales por la médula y los nervios.'],
    pt: ['Cérebro', 'Cerca de 86 bilhões de neurônios. Envia e recebe sinais pela medula e pelos nervos.'],
    fr: ['Cerveau', 'Environ 86 milliards de neurones. Il envoie et reçoit des signaux par la moelle et les nerfs.'],
  },
  spinalCord: {
    en: ['Spinal cord', 'A thick bundle of nerves inside the spine that links the brain with the body.'],
    es: ['Médula espinal', 'Un grueso haz de nervios dentro de la columna que une el cerebro con el cuerpo.'],
    pt: ['Medula espinhal', 'Um feixe grosso de nervos dentro da coluna que liga o cérebro ao corpo.'],
    fr: ['Moelle épinière', 'Un gros faisceau de nerfs dans la colonne qui relie le cerveau au corps.'],
  },
  armNerves: {
    en: ['Arm nerves', 'The median, ulnar and radial nerves move the arm and give feeling to the hand. The "funny bone" is the ulnar nerve.'],
    es: ['Nervios del brazo', 'Mediano, cubital y radial mueven el brazo y dan sensibilidad a la mano. El "hueso de la risa" es el cubital.'],
    pt: ['Nervos do braço', 'Mediano, ulnar e radial movem o braço e dão sensibilidade à mão. O "choque no cotovelo" é o ulnar.'],
    fr: ['Nerfs du bras', 'Médian, ulnaire et radial bougent le bras et donnent la sensibilité à la main. Le choc électrique quand on se cogne le coude vient du nerf ulnaire.'],
  },
  intercostalNerves: {
    en: ['Intercostal nerves', 'They run under each rib and control the muscles you use to breathe.'],
    es: ['Nervios intercostales', 'Corren bajo cada costilla y controlan los músculos de la respiración.'],
    pt: ['Nervos intercostais', 'Correm sob cada costela e controlam os músculos da respiração.'],
    fr: ['Nerfs intercostaux', 'Ils passent sous chaque côte et commandent les muscles de la respiration.'],
  },
  sciaticNerve: {
    en: ['Sciatic nerve', 'The longest and thickest nerve in the body, from the lower back down to the foot.'],
    es: ['Nervio ciático', 'El nervio más largo y grueso del cuerpo, de la espalda baja hasta el pie.'],
    pt: ['Nervo ciático', 'O nervo mais longo e grosso do corpo, da lombar até o pé.'],
    fr: ['Nerf sciatique', 'Le nerf le plus long et le plus épais du corps, du bas du dos jusqu’au pied.'],
  },
});
