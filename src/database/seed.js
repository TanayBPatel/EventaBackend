import { pool } from '../config/database.js';
import { hashPassword } from '../utils/encryption.js';

const seedData = async () => {
  try {
    console.log('🌱 Seeding database...\n');
    
    // Seed Cities
    console.log('Seeding cities...');
    const cities = [
      { name: 'Mumbai', state: 'Maharashtra', country: 'India' },
      { name: 'Delhi', state: 'Delhi', country: 'India' },
      { name: 'Bangalore', state: 'Karnataka', country: 'India' },
      { name: 'Hyderabad', state: 'Telangana', country: 'India' },
      { name: 'Chennai', state: 'Tamil Nadu', country: 'India' },
      { name: 'Kolkata', state: 'West Bengal', country: 'India' },
      { name: 'Pune', state: 'Maharashtra', country: 'India' },
    ];
    
    for (const city of cities) {
      await pool.query(
        'INSERT INTO cities (name, state, country) VALUES ($1, $2, $3) ON CONFLICT (name) DO NOTHING',
        [city.name, city.state, city.country]
      );
    }
    
    // Seed Categories
    console.log('Seeding categories...');
    const categories = [
      { name: 'Music Concert', slug: 'music-concert', description: 'Live music performances' },
      { name: 'Sports', slug: 'sports', description: 'Sporting events' },
      { name: 'Comedy Show', slug: 'comedy-show', description: 'Stand-up comedy' },
      { name: 'Theatre', slug: 'theatre', description: 'Theatrical performances' },
      { name: 'Workshop', slug: 'workshop', description: 'Educational workshops' },
      { name: 'Conference', slug: 'conference', description: 'Professional conferences' },
      { name: 'Festival', slug: 'festival', description: 'Cultural festivals' },
    ];
    
    for (const category of categories) {
      await pool.query(
        'INSERT INTO categories (name, slug, description) VALUES ($1, $2, $3) ON CONFLICT (slug) DO NOTHING',
        [category.name, category.slug, category.description]
      );
    }
    
    // Seed Admin User
    console.log('Seeding admin user...');
    const adminPassword = await hashPassword('admin123');
    const mumbaiResult = await pool.query('SELECT id FROM cities WHERE name = $1', ['Mumbai']);
    const mumbaiId = mumbaiResult.rows[0]?.id;
    
    await pool.query(
      `INSERT INTO users (email, password, name, role, city) 
       VALUES ($1, $2, $3, $4, $5) 
       ON CONFLICT (email) DO NOTHING`,
      ['admin@eventbooking.com', adminPassword, 'Admin User', 'ADMIN', mumbaiId]
    );
    
    // Seed Organizer User
    console.log('Seeding organizer user...');
    const organizerPassword = await hashPassword('organizer123');
    await pool.query(
      `INSERT INTO users (email, password, name, role, city) 
       VALUES ($1, $2, $3, $4, $5) 
       ON CONFLICT (email) DO NOTHING`,
      ['organizer@eventbooking.com', organizerPassword, 'Event Organizer', 'ORGANIZER', mumbaiId]
    );
    
    // Seed Regular User
    console.log('Seeding test user...');
    const userPassword = await hashPassword('user123');
    await pool.query(
      `INSERT INTO users (email, password, name, role, city) 
       VALUES ($1, $2, $3, $4, $5) 
       ON CONFLICT (email) DO NOTHING`,
      ['user@eventbooking.com', userPassword, 'Test User', 'USER', mumbaiId]
    );
    
    // Seed Sample Events
    console.log('Seeding sample events...');
    const organizerResult = await pool.query(
      'SELECT id FROM users WHERE email = $1',
      ['organizer@eventbooking.com']
    );
    const organizerId = organizerResult.rows[0]?.id;
    
    const concertCategoryResult = await pool.query(
      'SELECT id FROM categories WHERE slug = $1',
      ['music-concert']
    );
    const concertCategoryId = concertCategoryResult.rows[0]?.id;
    
    if (organizerId && concertCategoryId && mumbaiId) {
      const eventResult = await pool.query(
        `INSERT INTO events (
          organizer_id, title, description, category_id, venue, city_id,
          start_date, end_date, status, total_seats, available_seats, tags
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
        RETURNING id`,
        [
          organizerId,
          'Rock Night 2026',
          'An amazing rock music concert featuring top bands',
          concertCategoryId,
          'NSCI Dome',
          mumbaiId,
          new Date('2026-02-15T19:00:00'),
          new Date('2026-02-15T23:00:00'),
          'PUBLISHED',
          1000,
          1000,
          ['rock', 'music', 'concert']
        ]
      );
      
      const eventId = eventResult.rows[0].id;
      
      // Seed seat categories for the event
      const seatCategories = [
        { name: 'VIP', price: 5000, totalSeats: 100 },
        { name: 'Premium', price: 3000, totalSeats: 300 },
        { name: 'General', price: 1500, totalSeats: 600 },
      ];
      
      for (const category of seatCategories) {
        const categoryResult = await pool.query(
          `INSERT INTO seat_categories (event_id, name, price, total_seats, available_seats)
           VALUES ($1, $2, $3, $4, $5) RETURNING id`,
          [eventId, category.name, category.price, category.totalSeats, category.totalSeats]
        );
        
        const categoryId = categoryResult.rows[0].id;
        
        // Create seats
        for (let i = 1; i <= category.totalSeats; i++) {
          await pool.query(
            `INSERT INTO seats (event_id, seat_category_id, seat_number, row, section, status)
             VALUES ($1, $2, $3, $4, $5, $6)`,
            [eventId, categoryId, `${category.name[0]}${i}`, Math.ceil(i / 10), category.name, 'AVAILABLE']
          );
        }
      }
    }
    
    console.log('\n✅ Database seeded successfully!\n');
    console.log('Test accounts:');
    console.log('  Admin: admin@eventbooking.com / admin123');
    console.log('  Organizer: organizer@eventbooking.com / organizer123');
    console.log('  User: user@eventbooking.com / user123\n');
    
    process.exit(0);
  } catch (error) {
    console.error('❌ Seeding failed:', error);
    process.exit(1);
  }
};

seedData();
