require('dotenv').config();
const { Client, GatewayIntentBits, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, ModalBuilder, TextInputBuilder, TextInputStyle, StringSelectMenuBuilder } = require('discord.js');
const axios = require('axios');
const fs = require('fs');

const ALLOWED_IDS = ["1242561509800808509", "1511466511611461845"];
let botConfig = { logChannel: null, prefix: "+" };
if (fs.existsSync('./config.json')) botConfig = JSON.parse(fs.readFileSync('./config.json', 'utf8'));

const client = new Client({
    intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent, GatewayIntentBits.GuildMembers]
});

const API_URL = "https://itsmimiworld.com/api/bot";
const API_KEY = process.env.BOT_API_KEY;

client.once('clientReady', () => console.log(`MimiWorld - Protect en ligne : ${client.user.tag}`));

// --- FONCTION POUR GÉNÉRER LE MENU PRINCIPAL ---
async function buildMainPanel() {
    try {
        const res = await axios.get(`${API_URL}/data`, { headers: { 'x-api-key': API_KEY } });
        const settingsRes = await axios.get(`https://itsmimiworld.com/api/settings`);
        const stats = res.data;
        const settings = settingsRes.data;

        const embed = new EmbedBuilder()
            .setTitle(`👑 Dashboard - ${settings.name || "Mimi World"}`)
            .setDescription(`Bienvenue sur le panel de gestion de ton site.\n\n**📊 Statistiques en direct :**\n🎬 **Clips :** ${stats.clips.length}\n🚩 **Signalements :** ${stats.reports.length}\n🐞 **Bugs :** ${stats.bugs.length}\n⛔ **Shadowbans :** ${stats.shadowbans.length}`)
            .setColor(settings.accent || '#b026ff')
            .setThumbnail(client.user.displayAvatarURL())
            .setFooter({ text: 'MimiWorld - Protect • Panel interactif' });

        const row1 = new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId('nav_clips').setLabel('🎬 Gérer les clips').setStyle(ButtonStyle.Primary),
            new ButtonBuilder().setCustomId('nav_reports').setLabel('🚩 Signalements').setStyle(ButtonStyle.Danger),
            new ButtonBuilder().setCustomId('nav_bugs').setLabel('🐞 Bugs').setStyle(ButtonStyle.Danger)
        );
        const row2 = new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId('nav_patch').setLabel('📝 Patch Notes').setStyle(ButtonStyle.Success),
            new ButtonBuilder().setCustomId('nav_links').setLabel('🔗 Liens').setStyle(ButtonStyle.Success),
            new ButtonBuilder().setCustomId('nav_appearance').setLabel('🎨 Apparence').setStyle(ButtonStyle.Secondary)
        );

        return { embeds: [embed], components: [row1, row2] };
    } catch (e) {
        return { content: "❌ Erreur : Impossible de joindre l'API du site. Vérifie que Render est réveillé.", components: [] };
    }
}

// --- COMMANDES TEXTE ---
client.on('messageCreate', async message => {
    if (message.author.bot || !message.guild) return;
    if (message.content.startsWith(botConfig.prefix) && !ALLOWED_IDS.includes(message.author.id)) {
        return message.reply("❌ Tu n'es pas autorisé à utiliser mes commandes.");
    }
    if (!message.content.startsWith(botConfig.prefix)) return;
    const command = message.content.slice(botConfig.prefix.length).trim().split(/ +/)[0].toLowerCase();

    if (command === 'panel') {
        const panel = await buildMainPanel();
        message.channel.send(panel); // Envoie le panel. Il ne disparaîtra plus.
    }
    if (command === 'config' && message.mentions.channels.first()) { 
        botConfig.logChannel = message.mentions.channels.first().id; fs.writeFileSync('./config.json', JSON.stringify(botConfig)); message.reply(`✅ Logs configurés.`); 
    }
});

// --- INTERACTIONS (Boutons, Menus, Formulaires) ---
client.on('interactionCreate', async interaction => {
    if (!ALLOWED_IDS.includes(interaction.user.id)) {
        return interaction.reply({ content: "❌ Tu n'es pas autorisé.", ephemeral: true });
    }

    if (interaction.isButton()) {
        const id = interaction.customId;

        // 🎬 BOUTON GÉRER LES CLIPS
        if (id === 'nav_clips') {
            await interaction.deferReply({ ephemeral: true }); // Ephemeral = privé, ne détruit pas le panel
            try {
                const res = await axios.get(`${API_URL}/data`, { headers: { 'x-api-key': API_KEY } });
                const clips = res.data.clips.slice(-25);
                if (clips.length === 0) return interaction.editReply({ content: "Aucun clip sur le site.", components: [] });

                const select = new StringSelectMenuBuilder()
                    .setCustomId('select_clip')
                    .setPlaceholder('Choisir un clip à gérer...')
                    .addOptions(clips.map(c => ({ label: `${c.pseudo} (${c.rank})`, description: `ID: ${c.id}`, value: c.id })));

                const row = new ActionRowBuilder().addComponents(select);
                interaction.editReply({ content: "**Gestion des Clips**\nSélectionne un clip ci-dessous :", components: [row] });
            } catch (e) { interaction.editReply("Erreur API."); }
        }

        // 🚩 BOUTON SIGNALEMENTS
        if (id === 'nav_reports') {
            await interaction.deferReply({ ephemeral: true });
            try {
                const res = await axios.get(`${API_URL}/data`, { headers: { 'x-api-key': API_KEY } });
                const reports = res.data.reports.slice(-5);
                if (reports.length === 0) return interaction.editReply({ content: "Aucun signalement.", components: [] });

                let embed = new EmbedBuilder().setTitle('🚩 Derniers Signalements').setColor('#e74c3c');
                reports.forEach((r, i) => embed.addFields({ name: `Signalement #${i+1}`, value: `Raison : ${r.reason}` }));
                
                const row = new ActionRowBuilder().addComponents(
                    ...reports.map((r, i) => new ButtonBuilder().setCustomId(`del_report_${r.id}`).setLabel(`Traiter #${i+1}`).setStyle(ButtonStyle.Danger))
                );
                interaction.editReply({ embeds: [embed], components: [row] });
            } catch (e) { interaction.editReply("Erreur API."); }
        }

        // 🐞 BOUTON BUGS
        if (id === 'nav_bugs') {
            await interaction.deferReply({ ephemeral: true });
            try {
                const res = await axios.get(`${API_URL}/data`, { headers: { 'x-api-key': API_KEY } });
                const bugs = res.data.bugs.slice(-5);
                if (bugs.length === 0) return interaction.editReply({ content: "Aucun bug signalé.", components: [] });

                let embed = new EmbedBuilder().setTitle('🐞 Derniers Bugs').setColor('#f39c12');
                bugs.forEach((b, i) => embed.addFields({ name: `Bug #${i+1}`, value: `De : ${b.pseudo}\nDesc : ${b.desc.slice(0, 50)}...` }));
                
                const row = new ActionRowBuilder().addComponents(
                    ...bugs.map((b, i) => new ButtonBuilder().setCustomId(`del_bug_${b.id}`).setLabel(`Résolu #${i+1}`).setStyle(ButtonStyle.Success))
                );
                interaction.editReply({ embeds: [embed], components: [row] });
            } catch (e) { interaction.editReply("Erreur API."); }
        }

        // 📝 BOUTON PATCH NOTES
        if (id === 'nav_patch') {
            const modal = new ModalBuilder().setCustomId('modal_patch').setTitle('Nouveau Patch Note');
            modal.addComponents(
                new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('patch_version').setLabel("Version (ex: v2.3)").setStyle(TextInputStyle.Short).setRequired(true)),
                new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('patch_title').setLabel("Titre").setStyle(TextInputStyle.Short).setRequired(true)),
                new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('patch_changes').setLabel("Changements (séparés par virgule)").setStyle(TextInputStyle.Paragraph).setRequired(true))
            );
            await interaction.showModal(modal);
        }

        // 🔗 BOUTON LIENS
        if (id === 'nav_links') {
            const modal = new ModalBuilder().setCustomId('modal_link').setTitle('Ajouter un lien');
            modal.addComponents(
                new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('link_label').setLabel("Nom (ex: Twitch)").setStyle(TextInputStyle.Short).setRequired(true)),
                new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('link_url').setLabel("URL (https://...)").setStyle(TextInputStyle.Short).setRequired(true))
            );
            await interaction.showModal(modal);
        }

        // 🎨 BOUTON APPARENCE
        if (id === 'nav_appearance') {
            await interaction.deferReply({ ephemeral: true });
            const res = await axios.get(`https://itsmimiworld.com/api/settings`);
            const s = res.data;
            const embed = new EmbedBuilder()
                .setTitle('🎨 Apparence du site')
                .setDescription(`**Nom :** ${s.name}\n**Couleur :** \`${s.accent}\`\n**Sous-titre :** ${s.tagline}`)
                .setColor(s.accent);

            const row = new ActionRowBuilder().addComponents(
                new ButtonBuilder().setCustomId('edit_name').setLabel('Changer le Nom').setStyle(ButtonStyle.Primary),
                new ButtonBuilder().setCustomId('edit_color').setLabel('Changer la Couleur').setStyle(ButtonStyle.Primary)
            );
            interaction.editReply({ embeds: [embed], components: [row] });
        }

        // --- ACTIONS (Traitement, Suppression) ---
        const parts = interaction.customId.split('_');
        if (parts[0] === 'del' && parts[1] === 'report') {
            await interaction.deferUpdate();
            await axios.delete(`${API_URL}/reports/${parts[2]}`, { headers: { 'x-api-key': API_KEY } });
            interaction.editReply({ content: "✅ Signalement traité et supprimé.", embeds: [], components: [] });
        }
        if (parts[0] === 'del' && parts[1] === 'bug') {
            await interaction.deferUpdate();
            await axios.delete(`${API_URL}/bugs/${parts[2]}`, { headers: { 'x-api-key': API_KEY } });
            interaction.editReply({ content: "✅ Bug marqué comme résolu.", embeds: [], components: [] });
        }
        if (parts[0] === 'del' && parts[1] === 'clip') {
            await interaction.deferUpdate();
            await axios.delete(`${API_URL}/clips/${parts[2]}`, { headers: { 'x-api-key': API_KEY } });
            interaction.editReply({ content: "✅ Clip supprimé du site.", embeds: [], components: [] });
        }
        if (parts[0] === 'sb' && parts[1] === 'clip') {
            await interaction.deferUpdate();
            await axios.post(`${API_URL}/shadowban`, { uid: parts[2], pseudo: parts[3] }, { headers: { 'x-api-key': API_KEY } });
            interaction.editReply({ content: `🤫 **${parts[3]}** a été shadowban.`, embeds: [], components: [] });
        }
    }

    // --- MENU DÉROULANT CLIPS ---
    if (interaction.isStringSelectMenu() && interaction.customId === 'select_clip') {
        await interaction.deferUpdate();
        const clipId = interaction.values[0];
        try {
            const res = await axios.get(`${API_URL}/data`, { headers: { 'x-api-key': API_KEY } });
            const clip = res.data.clips.find(c => c.id === clipId);
            if (!clip) return interaction.editReply({ content: "Clip introuvable.", components: [] });

            const embed = new EmbedBuilder()
                .setTitle(`🎬 Gestion du clip de ${clip.pseudo}`)
                .setColor('#b026ff')
                .addFields(
                    { name: 'Rang', value: `${clip.rank} ${clip.div || ''}`, inline: true },
                    { name: 'Plateforme', value: clip.platform, inline: true },
                    { name: 'UID Joueur', value: clip.uid, inline: true }
                );

            const rows = [];
            
            // 🟢 BOUTON POUR VOIR LE CLIP
            const linkRow = new ActionRowBuilder();
            if (clip.yt) {
                linkRow.addComponents(new ButtonBuilder().setLabel('📺 Regarder sur YouTube').setStyle(ButtonStyle.Link).setURL(`https://youtube.com/watch?v=${clip.yt}`));
            } else if (clip.medal) {
                linkRow.addComponents(new ButtonBuilder().setLabel('📺 Regarder sur Medal').setStyle(ButtonStyle.Link).setURL(clip.medal));
            } else if (clip.url) {
                linkRow.addComponents(new ButtonBuilder().setLabel('📺 Regarder la vidéo').setStyle(ButtonStyle.Link).setURL(clip.url));
            }
            if (linkRow.components.length > 0) rows.push(linkRow);

            // 🔴 BOUTONS D'ACTION
            const actionRow = new ActionRowBuilder().addComponents(
                new ButtonBuilder().setCustomId(`del_clip_${clip.id}`).setLabel('Supprimer').setStyle(ButtonStyle.Danger),
                new ButtonBuilder().setCustomId(`sb_clip_${clip.uid}_${clip.pseudo}`).setLabel('Shadowban').setStyle(ButtonStyle.Secondary)
            );
            rows.push(actionRow);

            interaction.editReply({ embeds: [embed], components: rows });
        } catch (e) { interaction.editReply({ content: "Erreur API.", components: [] }); }
    }

    // --- SOUMISSION DES FORMULAIRES ---
    if (interaction.isModalSubmit()) {
        await interaction.deferReply({ ephemeral: true }); // Empêche le crash "n'a pas répondu"
        
        if (interaction.customId === 'modal_patch') {
            const data = { version: interaction.fields.getTextInputValue('patch_version'), title: interaction.fields.getTextInputValue('patch_title'), changes: interaction.fields.getTextInputValue('patch_changes').split(',').map(c => c.trim()), date: new Date().toISOString().split('T')[0] };
            try { await axios.post(`${API_URL}/patchnotes`, data, { headers: { 'x-api-key': API_KEY } }); interaction.editReply({ content: `✅ Patch Note **${data.version}** ajouté !` }); } catch (e) { interaction.editReply({ content: "❌ Erreur." }); }
        }
        if (interaction.customId === 'modal_link') {
            const label = interaction.fields.getTextInputValue('link_label');
            const url = interaction.fields.getTextInputValue('link_url');
            try { await axios.post(`${API_URL}/addlink`, { label, url }, { headers: { 'x-api-key': API_KEY } }); interaction.editReply({ content: `✅ Lien **${label}** ajouté !` }); } catch (e) { interaction.editReply({ content: "❌ Erreur." }); }
        }
        if (interaction.customId === 'edit_name') {
            const name = interaction.fields.getTextInputValue('new_name');
            await axios.post(`${API_URL}/appearance`, { name }, { headers: { 'x-api-key': API_KEY } });
            interaction.editReply({ content: `✅ Nom changé en **${name}** !` });
        }
        if (interaction.customId === 'edit_color') {
            const color = interaction.fields.getTextInputValue('new_color');
            await axios.post(`${API_URL}/appearance`, { accent: color }, { headers: { 'x-api-key': API_KEY } });
            interaction.editReply({ content: `✅ Couleur changée en **${color}** !` });
        }
    }
});

client.login(process.env.DISCORD_TOKEN);